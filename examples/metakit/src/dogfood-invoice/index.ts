import { Schema } from 'effect'
import { Bool, Eq, Expr, Num, Opt, Ord, Path, Transition } from '@doeixd/metakit'
import { Text } from '@doeixd/metakit/domain'
import * as Graph from '@doeixd/metakit/graph'
import * as Kit from '@doeixd/metakit/kit'
import * as Machine from '@doeixd/metakit/machine'
import * as Policy from '@doeixd/metakit/policy'
import * as Relation from '@doeixd/metakit/relation'
import * as Tooling from '@doeixd/metakit/tooling'
import {
  pgTable,
  text as pgText,
  integer as pgInteger,
  boolean as pgBoolean,
} from 'drizzle-orm/pg-core'

export const BoundedCents = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10_000_000 }))
export const ClearanceLevel = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 5 }))

export const Role = Schema.Literals(['viewer', 'billing', 'manager', 'admin'])
export const InvoiceStatus = Schema.Literals(['draft', 'issued', 'paid', 'void'])

export const Principal = Schema.Struct({
  id: Text.wellFormed,
  tenantId: Text.wellFormed,
  role: Role,
  approvalLimitCents: BoundedCents,
  clearanceLevel: ClearanceLevel,
})
export type Principal = typeof Principal.Type

export const Invoice = Schema.Struct({
  id: Text.wellFormed,
  tenantId: Text.wellFormed,
  ownerId: Text.wellFormed,
  status: InvoiceStatus,
  totalCents: BoundedCents,
  taxCents: BoundedCents,
  note: Schema.NullOr(Text.schema),
  confidential: Schema.Boolean,
}).pipe(Expr.refine($ => Num.lte($.taxCents, $.totalCents)))
export type Invoice = typeof Invoice.Type

export const InvoiceLine = Schema.Struct({
  id: Text.wellFormed,
  invoiceId: Text.wellFormed,
  tenantId: Text.wellFormed,
  amountCents: BoundedCents,
  restricted: Schema.Boolean,
})
export type InvoiceLine = typeof InvoiceLine.Type

export const InvoicePolicyInput = Schema.Struct({
  maxDeltaCents: BoundedCents,
})
export type InvoicePolicyInput = typeof InvoicePolicyInput.Type

export const InvoiceLines = Relation.define({
  name: 'Invoice.lines',
  from: InvoiceLine,
  to: Invoice,
  key: inv => inv.id,
  by: line => line.invoiceId,
})

export const LinePolicy = Policy.make({
  row: InvoiceLine,
  principal: Principal,
  always: ({ row, principal }) => ({
    sameTenant: Eq.is(row.tenantId, principal.tenantId),
  }),
  rules: ({ row, principal }) => ({
    read: Expr.any(Bool.not(row.restricted), Eq.oneOf(principal.role, ['manager', 'admin'])),
  }),
})

export const ReadableLines = Policy.readable(InvoiceLines, LinePolicy, LinePolicy.rules.read)

const rowOnly = Path.from(Schema.Struct({ row: Invoice }))
const isDraftRow = Eq.is(rowOnly.row.status, 'draft')

export const BaseInvoicePolicy = Policy.make({
  row: Invoice,
  principal: Principal,
  input: InvoicePolicyInput,
  always: ({ row, principal }) => ({
    sameTenant: Eq.is(row.tenantId, principal.tenantId),
  }),
  rules: ({ row, principal, next, input }) => ({
    read: Expr.any(
      Eq.is(principal.role, 'admin'),
      Eq.is(principal.role, 'manager'),
      Expr.all(
        Bool.not(row.confidential),
        Expr.any(Eq.is(principal.role, 'billing'), Eq.is(row.ownerId, principal.id)),
      ),
    ),
    issue: Expr.all(
      Eq.is(row.status, 'draft'),
      Expr.any(
        Eq.is(principal.role, 'admin'),
        Expr.all(
          Eq.is(principal.role, 'manager'),
          Ord.lte(row.totalCents, principal.approvalLimitCents),
        ),
      ),
    ),
    updateAmount: Expr.all(
      Eq.is(row.status, 'draft'),
      Policy.onNext(isDraftRow),
      Eq.oneOf(principal.role, ['manager', 'admin']),
      Eq.is(next.ownerId, row.ownerId),
      Ord.lte(next.totalCents, principal.approvalLimitCents),
      Ord.lte(Num.sub(next.totalCents, row.totalCents), input.maxDeltaCents),
    ),
    readWithVisibleLines: Expr.all(
      Eq.is(principal.role, 'billing'),
      Bool.not(row.confidential),
      Ord.gt(Relation.count(row, ReadableLines), 0),
    ),
  }),
})

export const AuditInvoicePolicy = Policy.make({
  row: Invoice,
  principal: Principal,
  always: ({ row, principal }) => ({
    sameTenant: Eq.is(row.tenantId, principal.tenantId),
  }),
  rules: ({ row, principal }) => ({
    readUrgentNote: Expr.all(
      Eq.oneOf(principal.role, ['manager', 'admin']),
      Opt.getOrElse(Eq.equals(row.note, 'urgent'), false),
    ),
    inspectDraftStrict: Expr.all(
      Eq.oneOf(principal.role, ['manager', 'admin']),
      Eq.equals(row.status, 'draft'),
    ),
  }),
})

export const ComposedInvoicePolicy = Policy.compose(BaseInvoicePolicy, AuditInvoicePolicy)

export const NonConfidentialInvoicePolicy = Policy.restrict(ComposedInvoicePolicy, {
  always: ({ row }) => ({
    nonConfidential: Bool.not(row.confidential),
  }),
})

export const ReadOnlyNonConfidentialPolicy = Policy.restrict(ComposedInvoicePolicy, {
  always: ({ row }) => ({
    nonConfidential: Bool.not(row.confidential),
  }),
  keep: [ComposedInvoicePolicy.rules.read],
})

export const DeadRulePolicy = Policy.make({
  row: Invoice,
  principal: Principal,
  rules: ({ row }) => ({
    impossibleTotal: Expr.all(Ord.gt(row.totalCents, 5_000_000), Ord.lt(row.totalCents, 1_000_000)),
  }),
})

const policyEnv = Path.from(Schema.Struct({ row: Invoice, principal: Principal }))

export const UnlowerableSanctionsRule = Expr.all(
  Eq.is(policyEnv.row.tenantId, policyEnv.principal.tenantId),
  Expr.opaque(
    {
      name: 'externalSanctionsCheck',
      reads: [policyEnv.row.ownerId, policyEnv.principal.id],
    },
    (env: { readonly row: Invoice; readonly principal: Principal }) =>
      env.row.ownerId !== 'sanctioned-user',
  ),
)

// Transition kept strictly apart from Policy authorization:
// checks business validity only, never principal.role.
export const IssueDraft = Transition.make({
  state: Invoice,
  input: Schema.Struct({}),
  when: ({ state }) => Expr.all(Eq.is(state.status, 'draft'), Ord.gt(state.totalCents, 0)),
  apply: ({ state }) => [Transition.set(state.status, 'issued')],
  ensures: ({ next }) => Eq.is(next.status, 'issued'),
})

export const VoidDraft = Transition.make({
  state: Invoice,
  input: Schema.Struct({}),
  when: ({ state }) => Eq.is(state.status, 'draft'),
  apply: ({ state }) => [Transition.set(state.status, 'void')],
  ensures: ({ next }) => Eq.is(next.status, 'void'),
})

export const InvoiceMachine = Machine.make({
  state: Invoice,
  transitions: {
    IssueDraft,
    VoidDraft,
  },
})

const invPath = Path.from(Invoice)
export const InvoiceQueries = {
  isDraft: Eq.is(invPath.status, 'draft'),
  netCents: Num.sub(invPath.totalCents, invPath.taxCents),
  hasNote: Opt.isSome(invPath.note),
} as const

export const InvoiceGraphAnalysis = Graph.analyze(InvoiceMachine, InvoiceQueries)

export const invoicesPgTable = pgTable('invoices', {
  id: pgText('id').primaryKey(),
  tenantId: pgText('tenant_id').notNull(),
  ownerId: pgText('owner_id').notNull(),
  status: pgText('status').notNull(),
  totalCents: pgInteger('total_cents').notNull(),
  taxCents: pgInteger('tax_cents').notNull(),
  note: pgText('note'),
  confidential: pgBoolean('confidential').notNull(),
})

export const invoiceLinesPgTable = pgTable('invoice_lines', {
  id: pgText('id').primaryKey(),
  invoiceId: pgText('invoice_id').notNull(),
  tenantId: pgText('tenant_id').notNull(),
  amountCents: pgInteger('amount_cents').notNull(),
  restricted: pgBoolean('restricted').notNull(),
})

export const InvoiceRefs = Kit.refs('dogfood.invoice', {
  lines: InvoiceLines,
  linePolicy: LinePolicy,
  invoicePolicy: ComposedInvoicePolicy,
  isDraft: InvoiceQueries.isDraft,
  netCents: InvoiceQueries.netCents,
  machine: InvoiceMachine,
})

export const InvoiceDefinitions = [
  Tooling.Definition.relation(InvoiceRefs.lines, InvoiceLines),
  Tooling.Definition.policy(InvoiceRefs.linePolicy, LinePolicy),
  Tooling.Definition.policy(InvoiceRefs.invoicePolicy, ComposedInvoicePolicy),
  Tooling.Definition.expr(InvoiceRefs.isDraft, InvoiceQueries.isDraft),
  Tooling.Definition.expr(InvoiceRefs.netCents, InvoiceQueries.netCents),
  Tooling.Definition.machine(InvoiceRefs.machine, InvoiceMachine),
] as const
