import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import { Effect, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Transition, Verdict } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Compile from '@doeixd/metakit/compile'
import * as Drizzle from '@doeixd/metakit-drizzle'
import * as Graph from '@doeixd/metakit/graph'
import * as GraphReadiness from '@doeixd/metakit/graph/readiness'
import * as Policy from '@doeixd/metakit/policy'
import * as Prove from '@doeixd/metakit/prove'
import * as Relation from '@doeixd/metakit/relation'
import * as Sql from '@doeixd/metakit/sql'
import * as Tooling from '@doeixd/metakit/tooling'
import * as ToolingVerify from '@doeixd/metakit/tooling/verify'
import {
  BaseInvoicePolicy,
  ComposedInvoicePolicy,
  DeadRulePolicy,
  Invoice,
  InvoiceDefinitions,
  InvoiceGraphAnalysis,
  InvoiceLine,
  InvoiceLines,
  InvoiceMachine,
  InvoiceQueries,
  InvoiceRefs,
  IssueDraft,
  NonConfidentialInvoicePolicy,
  Principal,
  ReadOnlyNonConfidentialPolicy,
  UnlowerableSanctionsRule,
  invoiceLinesPgTable,
  invoicesPgTable,
} from '../src/dogfood-invoice/index.js'

const tenantA = 'tenant-a'
const tenantB = 'tenant-b'

const adminA: Principal = {
  id: 'u-admin',
  tenantId: tenantA,
  role: 'admin',
  approvalLimitCents: 10_000_000,
  clearanceLevel: 5,
}

const managerA: Principal = {
  id: 'u-mgr',
  tenantId: tenantA,
  role: 'manager',
  approvalLimitCents: 50_000,
  clearanceLevel: 3,
}

const billingA: Principal = {
  id: 'u-bill',
  tenantId: tenantA,
  role: 'billing',
  approvalLimitCents: 10_000,
  clearanceLevel: 2,
}

const viewerA: Principal = {
  id: 'u-view',
  tenantId: tenantA,
  role: 'viewer',
  approvalLimitCents: 0,
  clearanceLevel: 1,
}

const adminB: Principal = {
  id: 'u-admin-b',
  tenantId: tenantB,
  role: 'admin',
  approvalLimitCents: 10_000_000,
  clearanceLevel: 5,
}

const sampleInvoices: ReadonlyArray<Invoice> = [
  {
    id: 'inv-1',
    tenantId: tenantA,
    ownerId: 'u-view',
    status: 'draft',
    totalCents: 20_000,
    taxCents: 2_000,
    note: 'urgent',
    confidential: false,
  },
  {
    id: 'inv-2',
    tenantId: tenantA,
    ownerId: 'u-bill',
    status: 'draft',
    totalCents: 80_000,
    taxCents: 8_000,
    note: null,
    confidential: true,
  },
  {
    id: 'inv-3',
    tenantId: tenantA,
    ownerId: 'u-mgr',
    status: 'issued',
    totalCents: 30_000,
    taxCents: 3_000,
    note: 'regular',
    confidential: false,
  },
  {
    id: 'inv-4',
    tenantId: tenantB,
    ownerId: 'u-admin-b',
    status: 'draft',
    totalCents: 15_000,
    taxCents: 1_500,
    note: 'urgent',
    confidential: false,
  },
]

const sampleLines: ReadonlyArray<InvoiceLine> = [
  {
    id: 'line-1',
    invoiceId: 'inv-1',
    tenantId: tenantA,
    amountCents: 15_000,
    restricted: false,
  },
  {
    id: 'line-2',
    invoiceId: 'inv-1',
    tenantId: tenantA,
    amountCents: 5_000,
    restricted: true,
  },
  {
    id: 'line-3',
    invoiceId: 'inv-2',
    tenantId: tenantA,
    amountCents: 80_000,
    restricted: true,
  },
  {
    id: 'line-4',
    invoiceId: 'inv-3',
    tenantId: tenantA,
    amountCents: 30_000,
    restricted: false,
  },
]

const samplePrincipals: ReadonlyArray<Principal> = [adminA, managerA, billingA, viewerA, adminB]

describe('W11 Cold Build 3 — RBAC Invoice Permissions', () => {
  describe('Policy.make, onNext, compose, restrict, Policy.decide (4-way), and ScopedRelation', () => {
    it('evaluates Allowed, Denied(false), Denied(null), and Refused via Policy.decide', () => {
      const inv1 = sampleInvoices[0]!
      const inv2 = sampleInvoices[1]!

      // 1. Allowed
      expect(
        Policy.decide(ComposedInvoicePolicy, ComposedInvoicePolicy.rules.readUrgentNote, {
          row: inv1,
          principal: managerA,
        }),
      ).toEqual({ _tag: 'Allowed' })

      // 2. Denied (false) — viewer is not manager/admin
      expect(
        Policy.decide(ComposedInvoicePolicy, ComposedInvoicePolicy.rules.readUrgentNote, {
          row: inv1,
          principal: viewerA,
        }),
      ).toEqual({ _tag: 'Denied', because: 'false' })

      // 3. Denied (null) — SQL-style Eq.equals evaluates to null when the field is null at runtime
      const envWithNullStatus = JSON.parse(
        JSON.stringify({ row: { ...inv1, status: null }, principal: managerA }),
      )
      expect(
        Policy.decide(
          ComposedInvoicePolicy,
          ComposedInvoicePolicy.rules.inspectDraftStrict,
          envWithNullStatus,
        ),
      ).toEqual({ _tag: 'Denied', because: 'null' })

      // Nullable note wrapped in Opt.getOrElse(..., false) denies with 'false' on null note
      expect(
        Policy.decide(ComposedInvoicePolicy, ComposedInvoicePolicy.rules.readUrgentNote, {
          row: inv2,
          principal: managerA,
        }),
      ).toEqual({ _tag: 'Denied', because: 'false' })

      // 4. Refused — unportable NUL byte in note triggers refusal
      const poisonedInvoice: Invoice = { ...inv1, note: 'urgent\0' }
      const refused = Policy.decide(
        ComposedInvoicePolicy,
        ComposedInvoicePolicy.rules.readUrgentNote,
        { row: poisonedInvoice, principal: managerA },
      )
      expect(refused._tag).toBe('Refused')
    })

    it('enforces input and onNext in updateAmount', () => {
      const inv1 = sampleInvoices[0]!
      const nextOk: Invoice = { ...inv1, totalCents: 35_000 }
      const nextIssued: Invoice = { ...inv1, status: 'issued', totalCents: 35_000 }
      const nextTooHighDelta: Invoice = { ...inv1, totalCents: 45_000 }

      expect(
        Policy.allow(ComposedInvoicePolicy, ComposedInvoicePolicy.rules.updateAmount, {
          row: inv1,
          next: nextOk,
          principal: managerA,
          input: { maxDeltaCents: 20_000 },
        }),
      ).toBe(true)

      // Fails onNext(isDraftRow)
      expect(
        Policy.allow(ComposedInvoicePolicy, ComposedInvoicePolicy.rules.updateAmount, {
          row: inv1,
          next: nextIssued,
          principal: managerA,
          input: { maxDeltaCents: 20_000 },
        }),
      ).toBe(false)

      // Fails input.maxDeltaCents
      expect(
        Policy.allow(ComposedInvoicePolicy, ComposedInvoicePolicy.rules.updateAmount, {
          row: inv1,
          next: nextTooHighDelta,
          principal: managerA,
          input: { maxDeltaCents: 20_000 },
        }),
      ).toBe(false)
    })

    it('strengthens policy via Policy.restrict without weakening always', () => {
      const confidentialInv = sampleInvoices[1]!
      const openInv = sampleInvoices[0]!

      // Admin can read confidential invoice in ComposedInvoicePolicy
      expect(
        Policy.allow(ComposedInvoicePolicy, ComposedInvoicePolicy.rules.read, {
          row: confidentialInv,
          principal: adminA,
        }),
      ).toBe(true)

      // Restricted policy forbids confidential invoices even for admin
      expect(
        Policy.allow(NonConfidentialInvoicePolicy, NonConfidentialInvoicePolicy.rules.read, {
          row: confidentialInv,
          principal: adminA,
        }),
      ).toBe(false)

      // Open invoice still allowed in same tenant
      expect(
        Policy.allow(NonConfidentialInvoicePolicy, NonConfidentialInvoicePolicy.rules.read, {
          row: openInv,
          principal: adminA,
        }),
      ).toBe(true)

      // Cross-tenant always rule preserved
      expect(
        Policy.allow(NonConfidentialInvoicePolicy, NonConfidentialInvoicePolicy.rules.read, {
          row: openInv,
          principal: adminB,
        }),
      ).toBe(false)
    })

    it('scopes related line items via Policy.readable / ScopedRelation', () => {
      const inv1 = sampleInvoices[0]!
      const inv1WithOnlyRestricted = Relation.withRows(
        inv1,
        InvoiceLines,
        sampleLines.filter(l => l.invoiceId === 'inv-1' && l.restricted),
      )
      const inv1WithAllLines = Relation.withRows(
        inv1,
        InvoiceLines,
        sampleLines.filter(l => l.invoiceId === 'inv-1'),
      )

      // Billing cannot see restricted lines, so count of readable lines is 0
      expect(
        Policy.allow(BaseInvoicePolicy, BaseInvoicePolicy.rules.readWithVisibleLines, {
          row: inv1WithOnlyRestricted,
          principal: billingA,
        }),
      ).toBe(false)

      // Billing can see the non-restricted line, so count of readable lines is 1 > 0
      expect(
        Policy.allow(BaseInvoicePolicy, BaseInvoicePolicy.rules.readWithVisibleLines, {
          row: inv1WithAllLines,
          principal: billingA,
        }),
      ).toBe(true)
    })

    it('supports partial evaluation via Policy.can', () => {
      // Knowing only principal is adminA is not enough (tenantId could differ) -> Unknown
      const vUnknown = Policy.can(ComposedInvoicePolicy, ComposedInvoicePolicy.rules.read, {
        principal: adminA,
      })
      expect(Verdict.isUnknown(vUnknown)).toBe(true)

      // Knowing invoice status is 'issued' makes `issue` False without knowing principal
      const vFalse = Policy.can(ComposedInvoicePolicy, ComposedInvoicePolicy.rules.issue, {
        row: sampleInvoices[2]!,
      })
      expect(Verdict.isFalse(vFalse)).toBe(true)
    })
  })

  describe('Policy.checkImplication / checkConsistent and Prove.policyImplies / policyAllConsistent', () => {
    it('detects dead rule synchronously via Policy.checkConsistent and via Prove.policyAllConsistent', async () => {
      const syncCheck = Policy.checkConsistent(DeadRulePolicy, DeadRulePolicy.rules.impossibleTotal)
      expect(Verdict.isFalse(syncCheck)).toBe(true)

      const proofReport = await Effect.runPromise(Prove.policyAllConsistent(DeadRulePolicy))
      expect(proofReport.ok).toBe(false)
      expect(proofReport.unreachable).toContain('impossibleTotal')
    })

    it('proves non-disclosure: issue implies read (sync + Z3)', async () => {
      // Check Tier 3 sync check (may return True or Unknown)
      const syncImpl = Policy.checkImplication(
        NonConfidentialInvoicePolicy,
        NonConfidentialInvoicePolicy.rules.issue,
        NonConfidentialInvoicePolicy.rules.read,
      )
      expect(Verdict.isFalse(syncImpl)).toBe(false)

      // Prove with Z3: whoever can issue an invoice can also read it
      const z3Impl = await Effect.runPromise(
        Prove.policyImplies(
          ComposedInvoicePolicy,
          ComposedInvoicePolicy.rules.issue,
          ComposedInvoicePolicy.rules.read,
        ),
      )
      expect(Verdict.isTrue(z3Impl)).toBe(true)

      // Refute converse: read does NOT imply issue (viewer/owner can read but cannot issue)
      const converse = await Effect.runPromise(
        Prove.policyImplies(
          ComposedInvoicePolicy,
          ComposedInvoicePolicy.rules.read,
          ComposedInvoicePolicy.rules.issue,
        ),
      )
      expect(Verdict.isFalse(converse)).toBe(true)
    })

    it('proves all rules in ReadOnlyNonConfidentialPolicy are consistent (reachable)', async () => {
      const report = await Effect.runPromise(
        Prove.policyAllConsistent(ReadOnlyNonConfidentialPolicy),
      )
      expect(report.ok).toBe(true)
      expect(report.unreachable).toEqual([])
    })
  })

  describe('SQL (PGlite & node:sqlite) and Drizzle.toWhere parity + named SQL refusal', () => {
    it('matches Policy.allow / Expr.evalResult on PGlite, node:sqlite, and Drizzle.toWhere', async () => {
      // 1. Setup PGlite + Drizzle
      const pglite = new PGlite()
      await pglite.exec(`
        CREATE TABLE invoices (
          id TEXT PRIMARY KEY,
          tenant_id TEXT NOT NULL,
          owner_id TEXT NOT NULL,
          status TEXT NOT NULL,
          total_cents INTEGER NOT NULL,
          tax_cents INTEGER NOT NULL,
          note TEXT,
          confidential BOOLEAN NOT NULL
        );
        CREATE TABLE invoice_lines (
          id TEXT PRIMARY KEY,
          invoice_id TEXT NOT NULL,
          tenant_id TEXT NOT NULL,
          amount_cents INTEGER NOT NULL,
          restricted BOOLEAN NOT NULL
        );
      `)

      for (const inv of sampleInvoices) {
        await pglite.query(
          `INSERT INTO invoices (id, tenant_id, owner_id, status, total_cents, tax_cents, note, confidential)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            inv.id,
            inv.tenantId,
            inv.ownerId,
            inv.status,
            inv.totalCents,
            inv.taxCents,
            inv.note,
            inv.confidential,
          ],
        )
      }
      for (const line of sampleLines) {
        await pglite.query(
          `INSERT INTO invoice_lines (id, invoice_id, tenant_id, amount_cents, restricted)
           VALUES ($1, $2, $3, $4, $5)`,
          [line.id, line.invoiceId, line.tenantId, line.amountCents, line.restricted],
        )
      }

      // 2. Setup node:sqlite
      const sqlite = new DatabaseSync(':memory:')
      sqlite.exec(`
        CREATE TABLE invoices (
          id TEXT PRIMARY KEY,
          tenantId TEXT NOT NULL,
          ownerId TEXT NOT NULL,
          status TEXT NOT NULL,
          totalCents INTEGER NOT NULL,
          taxCents INTEGER NOT NULL,
          note TEXT,
          confidential INTEGER NOT NULL
        );
        CREATE TABLE invoice_lines (
          id TEXT PRIMARY KEY,
          invoiceId TEXT NOT NULL,
          tenantId TEXT NOT NULL,
          amountCents INTEGER NOT NULL,
          restricted INTEGER NOT NULL
        );
      `)

      const insertInv = sqlite.prepare(
        `INSERT INTO invoices (id, tenantId, ownerId, status, totalCents, taxCents, note, confidential)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      for (const inv of sampleInvoices) {
        insertInv.run(
          inv.id,
          inv.tenantId,
          inv.ownerId,
          inv.status,
          inv.totalCents,
          inv.taxCents,
          inv.note,
          inv.confidential ? 1 : 0,
        )
      }

      const insertLine = sqlite.prepare(
        `INSERT INTO invoice_lines (id, invoiceId, tenantId, amountCents, restricted)
         VALUES (?, ?, ?, ?, ?)`,
      )
      for (const line of sampleLines) {
        insertLine.run(
          line.id,
          line.invoiceId,
          line.tenantId,
          line.amountCents,
          line.restricted ? 1 : 0,
        )
      }

      const dbPg = drizzlePg({ client: pglite })

      const snakeColumn = (segments: ReadonlyArray<string>) =>
        segments
          .join('_')
          .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
          .toLowerCase()

      const rulesToProbe = [
        ComposedInvoicePolicy.rules.read,
        ComposedInvoicePolicy.rules.issue,
        ComposedInvoicePolicy.rules.readUrgentNote,
      ] as const

      for (const rule of rulesToProbe) {
        for (const principal of samplePrincipals) {
          // Reference: Policy.allow & Expr.evalResult
          const expectedIds = sampleInvoices
            .filter(row => {
              const allowed = Policy.allow(ComposedInvoicePolicy, rule, { row, principal })
              const evalRes = Expr.evalResult(rule, { row, principal })
              const evalAllowed = Result.isSuccess(evalRes) && evalRes.success === true
              expect(allowed).toBe(evalAllowed)
              return allowed
            })
            .map(r => r.id)
            .sort()

          // PGlite via Sql.toWhere
          const pgWhere = Result.getOrThrow(
            Sql.toWhere(rule, {
              dialect: 'postgres',
              env: { principal },
              column: snakeColumn,
            }),
          )
          const pgRows = await pglite.query<{ id: string }>(
            `SELECT id FROM invoices WHERE ${pgWhere.text} ORDER BY id`,
            [...pgWhere.params],
          )
          expect(pgRows.rows.map(r => r.id)).toEqual(expectedIds)

          // node:sqlite via Sql.toWhere
          const sqWhere = Result.getOrThrow(
            Sql.toWhere(rule, {
              dialect: 'sqlite',
              env: { principal },
            }),
          )
          const IdRows = Schema.Array(Schema.Struct({ id: Schema.String }))
          const sqRows = Schema.decodeUnknownSync(IdRows)(
            sqlite
              .prepare(`SELECT id FROM invoices WHERE ${sqWhere.text} ORDER BY id`)
              .all(...sqWhere.params),
          )
          expect(sqRows.map(r => r.id)).toEqual(expectedIds)

          // Drizzle.toWhere on PGlite
          const drizzleWhere = Result.getOrThrow(
            Drizzle.toWhere(rule, invoicesPgTable, {
              dialect: 'postgres',
              env: { principal },
            }),
          )
          const drizzleRows = await dbPg
            .select({ id: invoicesPgTable.id })
            .from(invoicesPgTable)
            .where(drizzleWhere)
          expect(drizzleRows.map(r => r.id).sort()).toEqual(expectedIds)
        }
      }

      // Also probe ScopedRelation rule (`readWithVisibleLines`) in SQL & Drizzle!
      for (const principal of samplePrincipals) {
        const expectedIds = sampleInvoices
          .filter(inv => {
            const withLines = Relation.withRows(
              inv,
              InvoiceLines,
              sampleLines.filter(l => l.invoiceId === inv.id),
            )
            return Policy.allow(BaseInvoicePolicy, BaseInvoicePolicy.rules.readWithVisibleLines, {
              row: withLines,
              principal,
            })
          })
          .map(r => r.id)
          .sort()

        const pgRelWhere = Result.getOrThrow(
          Sql.toWhere(BaseInvoicePolicy.rules.readWithVisibleLines, {
            dialect: 'postgres',
            env: { principal },
            table: 'invoices',
            column: snakeColumn,
            relations: [[InvoiceLines, { table: 'invoice_lines', foreignKey: 'invoice_id' }]],
          }),
        )
        const pgRelRows = await pglite.query<{ id: string }>(
          `SELECT id FROM invoices WHERE ${pgRelWhere.text} ORDER BY id`,
          [...pgRelWhere.params],
        )
        expect(pgRelRows.rows.map(r => r.id)).toEqual(expectedIds)

        const sqRelWhere = Result.getOrThrow(
          Sql.toWhere(BaseInvoicePolicy.rules.readWithVisibleLines, {
            dialect: 'sqlite',
            env: { principal },
            table: 'invoices',
            relations: [[InvoiceLines, { table: 'invoice_lines', foreignKey: 'invoiceId' }]],
          }),
        )
        const IdRows = Schema.Array(Schema.Struct({ id: Schema.String }))
        const sqRelRows = Schema.decodeUnknownSync(IdRows)(
          sqlite
            .prepare(`SELECT id FROM invoices WHERE ${sqRelWhere.text} ORDER BY id`)
            .all(...sqRelWhere.params),
        )
        expect(sqRelRows.map(r => r.id)).toEqual(expectedIds)

        const drizzleRelWhere = Result.getOrThrow(
          Drizzle.toWhere(BaseInvoicePolicy.rules.readWithVisibleLines, invoicesPgTable, {
            dialect: 'postgres',
            env: { principal },
            relations: [
              [
                InvoiceLines,
                { table: invoiceLinesPgTable, foreignKey: invoiceLinesPgTable.invoiceId },
              ],
            ],
          }),
        )
        const drizzleRelRows = await dbPg
          .select({ id: invoicesPgTable.id })
          .from(invoicesPgTable)
          .where(drizzleRelWhere)
        expect(drizzleRelRows.map(r => r.id).sort()).toEqual(expectedIds)
      }

      sqlite.close()
      await pglite.close()
    }, 60_000)

    it('refuses unlowerable rule by name in Sql.toWhere and Drizzle.toWhere', () => {
      const pgRes = Sql.toWhere(UnlowerableSanctionsRule, {
        dialect: 'postgres',
        env: { principal: adminA },
      })
      expect(Result.isFailure(pgRes)).toBe(true)
      if (Result.isFailure(pgRes)) {
        expect(pgRes.failure.message).toContain('externalSanctionsCheck')
      }

      const sqRes = Sql.toWhere(UnlowerableSanctionsRule, {
        dialect: 'sqlite',
        env: { principal: adminA },
      })
      expect(Result.isFailure(sqRes)).toBe(true)
      if (Result.isFailure(sqRes)) {
        expect(sqRes.failure.message).toContain('externalSanctionsCheck')
      }

      const drRes = Drizzle.toWhere(UnlowerableSanctionsRule, invoicesPgTable, {
        dialect: 'postgres',
        env: { principal: adminA },
      })
      expect(Result.isFailure(drRes)).toBe(true)
      if (Result.isFailure(drRes)) {
        expect(drRes.failure.message).toContain('externalSanctionsCheck')
      }
    })
  })

  describe('Transition, Machine, Graph impact analysis, Abstract, Compile, and Prove.machine', () => {
    it('keeps IssueDraft transition apart from Policy and proves affected vs unaffected queries', async () => {
      const draftInv = sampleInvoices[0]!
      const stepped = Result.getOrThrow(Transition.step(IssueDraft, draftInv, {}))
      expect(stepped.state.status).toBe('issued')

      // Graph impact: IssueDraft affects isDraft, provably does NOT affect netCents or hasNote
      const affected = InvoiceGraphAnalysis.affectedBy.IssueDraft
      expect(affected).toContain('isDraft')
      expect(affected).not.toContain('netCents')
      expect(affected).not.toContain('hasNote')

      // Abstract checkTransition & Prove.machine
      const abstractVerdict = Abstract.checkTransition(Invoice, IssueDraft)
      expect(Verdict.isTrue(abstractVerdict)).toBe(true)

      const machineProof = await Effect.runPromise(Prove.machine(InvoiceMachine))
      expect(machineProof.ok).toBe(true)

      // Compile.expr agrees with Expr.eval
      const compiledNet = Compile.expr(InvoiceQueries.netCents)
      const compiledRes = compiledNet(draftInv)
      expect(compiledRes).toEqual({ ok: true, value: 18_000 })
      expect(Expr.eval(InvoiceQueries.netCents, draftInv)).toBe(18_000)

      // Graph.pruneStatic drops constant fields when status is known
      const pruned = Graph.pruneStatic(InvoiceQueries, { status: 'draft' })
      expect(pruned.staticValues.isDraft).toBe(true)
      expect(pruned.liveBindings).not.toHaveProperty('isDraft')

      // GraphReadiness.queryReadiness checks parameter binding and SQL lowering
      const notReady = GraphReadiness.queryReadiness(ComposedInvoicePolicy.rules.read, {})
      expect(notReady.ready).toBe(false)
      const ready = GraphReadiness.queryReadiness(ComposedInvoicePolicy.rules.read, {
        principal: adminA,
      })
      expect(ready.ready).toBe(true)
    })
  })

  describe('Tooling.makeIndex, Tooling.context, Tooling.obligations, and ToolingVerify.verify', () => {
    it('indexes Kit.Ref definitions (policy, relation, expr, machine) and runs context, obligations, verify', async () => {
      const index = await Effect.runPromise(Tooling.makeIndex(InvoiceDefinitions))

      const listed = await Effect.runPromise(index.list())
      expect(listed.length).toBe(InvoiceDefinitions.length)

      const ctx = await Effect.runPromise(Tooling.context(index, InvoiceRefs.invoicePolicy))
      expect(ctx.id).toBeTruthy()
      expect(ctx.kind).toBe('policy')
    })

    it('runs Tooling.obligations and ToolingVerify.verify', async () => {
      const index = await Effect.runPromise(Tooling.makeIndex(InvoiceDefinitions))
      const obls = await Effect.runPromise(Tooling.obligations(InvoiceDefinitions))
      expect(obls.counts.Refuted).toBe(0)

      const verified = await Effect.runPromise(ToolingVerify.verify(index, { timeoutMs: 5_000 }))
      expect(verified.obligations.counts.Refuted).toBe(0)
      expect(verified.obligations.counts.Proven).toBeGreaterThanOrEqual(7)

      const byClaim = new Map(
        verified.obligations.claims.map(c => [`${c.id}:${c.claim}`, c.status._tag]),
      )
      expect(byClaim.get('["dogfood.invoice","invoicePolicy"]:policy:rule:read')).toBe('Proven')
      expect(byClaim.get('["dogfood.invoice","invoicePolicy"]:policy:rule:issue')).toBe('Proven')
      expect(byClaim.get('["dogfood.invoice","invoicePolicy"]:policy:rule:updateAmount')).toBe(
        'Proven',
      )
      expect(byClaim.get('["dogfood.invoice","linePolicy"]:policy:rule:read')).toBe('Proven')
      expect(byClaim.get('["dogfood.invoice","machine"]:arm:IssueDraft')).toBe('Proven')
      expect(byClaim.get('["dogfood.invoice","machine"]:arm:VoidDraft')).toBe('Proven')
    })
  })
})
