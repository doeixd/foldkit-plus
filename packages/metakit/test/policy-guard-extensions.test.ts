import { Effect, Option, Result, Schema } from 'effect'
import { pgTable, integer as pgInt, text as pgText, boolean as pgBool } from 'drizzle-orm/pg-core'
import { Bool, Eq, Expr, Num, Path, Verdict } from '@doeixd/metakit'
import { Text } from '@doeixd/metakit/domain'
import * as Drizzle from '@doeixd/metakit/drizzle'
import * as Operation from '@doeixd/metakit/operation'
import { lowering, lowerings, piece } from '@doeixd/metakit/operation/sql'
import * as Policy from '@doeixd/metakit/policy'
import * as Prove from '@doeixd/metakit/prove'
import * as Relation from '@doeixd/metakit/relation'
import * as Sql from '@doeixd/metakit/sql'
import { describe, expect, it } from 'vitest'

const Task = Schema.Struct({
  id: Text.schema,
  projectId: Text.schema,
  tenantId: Text.schema,
  ownerId: Text.schema,
  status: Schema.Literals(['open', 'done']),
  locked: Schema.Boolean,
  priority: Schema.Int,
  note: Schema.NullOr(Text.schema),
  secret: Schema.NullOr(Schema.Int),
})

const Project = Schema.Struct({
  id: Text.schema,
  tenantId: Text.schema,
  ownerId: Text.schema,
})

const Comment = Schema.Struct({
  id: Text.schema,
  taskId: Text.schema,
  tenantId: Text.schema,
  authorId: Text.schema,
  hidden: Schema.Boolean,
})

const Principal = Schema.Struct({
  id: Text.schema,
  tenantId: Text.schema,
  isAdmin: Schema.Boolean,
  limit: Schema.Int,
})

const TransferInput = Schema.Struct({
  amount: Schema.Int.check(Schema.isGreaterThan(0)),
})

const projectTasks = Relation.define({
  name: 'projectTasks',
  from: Task,
  to: Project,
  key: p => p.id,
  by: t => t.projectId,
})

const taskComments = Relation.define({
  name: 'taskComments',
  from: Comment,
  to: Task,
  key: t => t.id,
  by: c => c.taskId,
})

const alice = { id: 'u1', tenantId: 't1', isAdmin: false, limit: 50 }
const admin = { id: 'u2', tenantId: 't1', isAdmin: true, limit: 500 }
const otherTenant = { id: 'u1', tenantId: 't2', isAdmin: true, limit: 500 }

const baseTask = {
  id: 'task-1',
  projectId: 'proj-1',
  tenantId: 't1',
  ownerId: 'u1',
  status: 'open' as const,
  locked: false,
  priority: 3,
  note: 'hello',
  secret: 10,
}

const baseProject = { id: 'proj-1', tenantId: 't1', ownerId: 'u1' }

describe('wider environment (row, next, input, principal), onNext & substituteNext', () => {
  it('enforces two-field update rules over { row, next, principal } and input rules', () => {
    const TaskPolicy = Policy.make({
      row: Task,
      principal: Principal,
      input: TransferInput,
      rules: ({ row, next, principal, input }) => ({
        Read: Eq.is(row.tenantId, principal.tenantId),
        Update: Bool.and(
          Eq.is(row.ownerId, principal.id),
          Bool.or(
            principal.isAdmin,
            Bool.and(Eq.is(next.ownerId, row.ownerId), Bool.not(row.locked)),
          ),
        ),
        Escalate: Bool.and(
          Eq.is(row.ownerId, principal.id),
          Num.lte(input.amount, principal.limit),
        ),
      }),
    })

    // Valid single-field status change
    expect(
      Policy.allow(TaskPolicy, TaskPolicy.rules.Update, {
        row: baseTask,
        next: { ...baseTask, status: 'done' },
        principal: alice,
      }),
    ).toBe(true)

    // Forbidden ownerId reassignment by non-admin
    expect(
      Policy.allow(TaskPolicy, TaskPolicy.rules.Update, {
        row: baseTask,
        next: { ...baseTask, ownerId: 'u2' },
        principal: alice,
      }),
    ).toBe(false)

    // Forbidden status change while locked by non-admin
    expect(
      Policy.allow(TaskPolicy, TaskPolicy.rules.Update, {
        row: { ...baseTask, locked: true },
        next: { ...baseTask, locked: true, status: 'done' },
        principal: alice,
      }),
    ).toBe(false)

    // Admin owning the row may reassign ownerId even when locked
    expect(
      Policy.allow(TaskPolicy, TaskPolicy.rules.Update, {
        row: { ...baseTask, ownerId: 'u2', locked: true },
        next: { ...baseTask, ownerId: 'u1', locked: true },
        principal: admin,
      }),
    ).toBe(true)

    // Input slice enforced
    expect(
      Policy.allow(TaskPolicy, TaskPolicy.rules.Escalate, {
        row: baseTask,
        principal: alice,
        input: { amount: 50 },
      }),
    ).toBe(true)
    expect(
      Policy.allow(TaskPolicy, TaskPolicy.rules.Escalate, {
        row: baseTask,
        principal: alice,
        input: { amount: 51 },
      }),
    ).toBe(false)
  })

  it('Policy.onNext rebinds both Path and Node.Opaque (declared and undeclared reads) to next', () => {
    const taskEnv = Path.forEnv({ row: Task, principal: Principal })
    const opaqueDeclared = Expr.opaque<
      { readonly row: typeof Task.Type; readonly principal: typeof Principal.Type },
      boolean
    >(
      { name: 'opaqueOwner', reads: [taskEnv.row.ownerId, taskEnv.principal.id] },
      env => env.row.ownerId === env.principal.id,
    )
    const opaqueUndeclared = Expr.opaque<
      { readonly row: typeof Task.Type; readonly principal: typeof Principal.Type },
      boolean
    >({ name: 'opaqueUndeclared' }, env => env.row.status === 'open')

    const pol = Policy.make({
      row: Task,
      principal: Principal,
      always: ({ row, principal }) => ({
        tenant: Eq.is(row.tenantId, principal.tenantId),
      }),
      rules: () => ({
        NextOwner: Policy.onNext(opaqueDeclared),
        NextOpen: Policy.onNext(opaqueUndeclared),
      }),
    })

    // Evaluates on `next`, never stale `row`
    expect(
      Policy.allow(pol, pol.rules.NextOwner, {
        row: { ...baseTask, ownerId: 'u1' },
        next: { ...baseTask, ownerId: 'u2' },
        principal: alice,
      }),
    ).toBe(false)
    expect(
      Policy.allow(pol, pol.rules.NextOwner, {
        row: { ...baseTask, ownerId: 'u2' },
        next: { ...baseTask, ownerId: 'u1' },
        principal: alice,
      }),
    ).toBe(true)

    // Undeclared-reads opaque also rebinds to `next` AND triggers automatic onNext(always)!
    expect(
      Policy.allow(pol, pol.rules.NextOpen, {
        row: { ...baseTask, status: 'open' },
        next: { ...baseTask, status: 'done' },
        principal: alice,
      }),
    ).toBe(false)
    expect(
      Policy.allow(pol, pol.rules.NextOpen, {
        row: { ...baseTask, status: 'done' },
        next: { ...baseTask, status: 'open', tenantId: 't2' },
        principal: alice,
      }),
    ).toBe(false)
  })

  it('Policy.substituteNext replaces written fields, falls back unwritten fields to row, and rejects next/unknown opaques', () => {
    const rowEnv = Policy.make({
      row: Task,
      principal: Principal,
      rules: ({ row, next }) => ({
        SameOwnerBump: Bool.and(
          Eq.is(next.ownerId, row.ownerId),
          Num.gt(next.priority, row.priority),
        ),
      }),
    })
    const subPass = Policy.substituteNext(rowEnv.rules.SameOwnerBump, {
      priority: Expr.lit(10),
    })
    expect(Expr.evaluate(subPass, { row: baseTask, principal: alice })).toBe(true)
    const subFail = Policy.substituteNext(rowEnv.rules.SameOwnerBump, {
      ownerId: Expr.lit('u2'),
      priority: Expr.lit(10),
    })
    expect(Expr.evaluate(subFail, { row: baseTask, principal: alice })).toBe(false)

    const updateEnv = Path.forEnv({ row: Task, next: Task })

    // Rejects unknown-reads Opaque
    const unknownOpaque = Expr.opaque<
      { readonly row: typeof Task.Type; readonly next: typeof Task.Type },
      boolean
    >({ name: 'mystery' }, () => true)
    expect(() => Policy.substituteNext(unknownOpaque, {})).toThrow(
      'cannot substitute "next" into opaque "mystery"',
    )

    // Rejects Opaque declaring reads on `next`
    const nextOpaque = Expr.opaque<
      { readonly row: typeof Task.Type; readonly next: typeof Task.Type },
      boolean
    >({ name: 'readsNext', reads: [updateEnv.next.status] }, env => env.next.status === 'open')
    expect(() => Policy.substituteNext(nextOpaque, {})).toThrow(
      'cannot substitute "next" into opaque "readsNext"',
    )

    // Rejects onNext-rebound Opaque
    const rowOnlyEnv = Path.forEnv({ row: Task })
    const rebound = Policy.onNext(
      Expr.opaque<{ readonly row: typeof Task.Type }, boolean>(
        { name: 'rowCheck', reads: [rowOnlyEnv.row.status] },
        env => env.row.status === 'open',
      ),
    )
    expect(() => Policy.substituteNext(rebound, {})).toThrow(
      'cannot substitute "next" into opaque "rowCheck"',
    )

    // Accepts Opaque that only reads `row` / `principal`
    const safeOpaque = Expr.opaque<
      { readonly row: typeof Task.Type; readonly next: typeof Task.Type },
      boolean
    >({ name: 'rowOnly', reads: [updateEnv.row.status] }, env => env.row.status === 'open')
    expect(Expr.evaluate(Policy.substituteNext(safeOpaque, {}), { row: baseTask })).toBe(true)
  })
})

describe('non-weakening composition (always, Policy.compose, Policy.restrict)', () => {
  it('enforces always on row and unconditionally on next for next-reading rules (prevents tenant escape)', () => {
    const TaskPolicy = Policy.make({
      row: Task,
      principal: Principal,
      always: ({ row, principal }) => ({
        tenantScope: Eq.is(row.tenantId, principal.tenantId),
      }),
      rules: ({ row, next, principal }) => ({
        Read: Eq.is(row.ownerId, principal.id),
        Update: Bool.and(Eq.is(row.ownerId, principal.id), Eq.is(next.ownerId, row.ownerId)),
      }),
    })

    expect(TaskPolicy.always.tenantScope.name).toBe('tenantScope')
    expect(Object.isFrozen(TaskPolicy.always)).toBe(true)

    // Read enforces tenantScope on row
    expect(
      Policy.allow(TaskPolicy, TaskPolicy.rules.Read, { row: baseTask, principal: alice }),
    ).toBe(true)
    expect(
      Policy.allow(TaskPolicy, TaskPolicy.rules.Read, {
        row: { ...baseTask, tenantId: 't2' },
        principal: alice,
      }),
    ).toBe(false)

    // Update enforces tenantScope on BOTH row AND next (tenant escape blocked!)
    expect(
      Policy.allow(TaskPolicy, TaskPolicy.rules.Update, {
        row: baseTask,
        next: { ...baseTask, status: 'done' },
        principal: alice,
      }),
    ).toBe(true)
    expect(
      Policy.allow(TaskPolicy, TaskPolicy.rules.Update, {
        row: baseTask,
        next: { ...baseTask, tenantId: 't2' },
        principal: alice,
      }),
    ).toBe(false)
  })

  it('Policy.compose unions always (enforcing across both policies and on next) and rejects collisions or incompatible schemas', () => {
    const readPol = Policy.make({
      row: Task,
      principal: Principal,
      always: ({ row, principal }) => ({
        tenantScope: Eq.is(row.tenantId, principal.tenantId),
      }),
      rules: ({ row, principal }) => ({
        Read: Eq.is(row.ownerId, principal.id),
      }),
    })

    const writePol = Policy.make({
      row: Task,
      principal: Principal,
      input: TransferInput,
      always: ({ row, principal }) => ({
        tenantScope: Eq.is(row.tenantId, principal.tenantId),
        unlocked: Bool.not(row.locked),
      }),
      rules: ({ row, next, principal, input }) => ({
        Update: Bool.and(
          Eq.is(row.ownerId, principal.id),
          Bool.and(Eq.is(next.ownerId, row.ownerId), Num.lte(input.amount, principal.limit)),
        ),
      }),
    })

    const combined = Policy.compose(readPol, writePol)
    expect(combined.inputSchema).toBe(TransferInput)
    expect(Object.keys(combined.always).sort()).toEqual(['tenantScope', 'unlocked'])

    // `writePol`'s `unlocked` always rule now applies to `Read`
    expect(
      Policy.allow(combined, combined.rules.Read, {
        row: { ...baseTask, locked: true },
        principal: alice,
      }),
    ).toBe(false)

    // `readPol`'s `tenantScope` and `unlocked` apply to `Update` on both `row` and `next`
    expect(
      Policy.allow(combined, combined.rules.Update, {
        row: baseTask,
        next: { ...baseTask, locked: true },
        principal: alice,
        input: { amount: 10 },
      }),
    ).toBe(false)
    expect(
      Policy.allow(combined, combined.rules.Update, {
        row: baseTask,
        next: { ...baseTask, tenantId: 't2' },
        principal: alice,
        input: { amount: 10 },
      }),
    ).toBe(false)
    expect(
      Policy.allow(combined, combined.rules.Update, {
        row: baseTask,
        next: { ...baseTask, status: 'done' },
        principal: alice,
        input: { amount: 10 },
      }),
    ).toBe(true)

    // Colliding rule key throws
    const collidingRule = Policy.make({
      row: Task,
      principal: Principal,
      rules: () => ({ Read: Expr.lit(true) }),
    })
    expect(() => Policy.compose(readPol, collidingRule)).toThrow('colliding rule "Read"')

    // Colliding always key with different expression throws
    const collidingAlways = Policy.make({
      row: Task,
      principal: Principal,
      always: ({ row }) => ({ tenantScope: Eq.is(row.status, 'open') }),
      rules: () => ({ Delete: Expr.lit(true) }),
    })
    expect(() => Policy.compose(readPol, collidingAlways)).toThrow(
      'colliding always rule "tenantScope"',
    )

    // Incompatible row, principal, or input schemas throw
    const otherRowPol = Policy.make({
      row: Project,
      principal: Principal,
      rules: () => ({ Delete: Expr.lit(true) }),
    })
    expect(() => Policy.compose(readPol as never, otherRowPol as never)).toThrow(
      'incompatible row schemas',
    )

    const otherPrincipalPol = Policy.make({
      row: Task,
      principal: Schema.Struct({ id: Text.schema }),
      rules: () => ({ Delete: Expr.lit(true) }),
    })
    expect(() => Policy.compose(readPol as never, otherPrincipalPol as never)).toThrow(
      'incompatible principal schemas',
    )

    const otherInputPol = Policy.make({
      row: Task,
      principal: Principal,
      input: Schema.Struct({ reason: Text.schema }),
      rules: () => ({ Delete: Expr.lit(true) }),
    })
    expect(() => Policy.compose(writePol as never, otherInputPol as never)).toThrow(
      'incompatible input schemas',
    )
  })

  it('Policy.restrict strengthens always/rules, enforces onNext when newly reading next, and refuses dropping always', () => {
    const base = Policy.make({
      row: Task,
      principal: Principal,
      always: ({ row, principal }) => ({
        tenantScope: Eq.is(row.tenantId, principal.tenantId),
      }),
      rules: ({ row, principal }) => ({
        Read: Eq.is(row.ownerId, principal.id),
        Delete: Eq.is(principal.isAdmin, true),
      }),
    })

    // Restrict: add extra always, strengthen Read with a `next` check, keep only Read
    const tighter = Policy.restrict(base, {
      always: ({ row }) => ({
        openOnly: Eq.is(row.status, 'open'),
      }),
      rules: ({ next }) => ({
        Read: Eq.is(next.status, 'open'),
      }),
      keep: [base.rules.Read],
    })

    expect(Object.keys(tighter.rules)).toEqual(['Read'])
    expect(Object.keys(tighter.always).sort()).toEqual(['openOnly', 'tenantScope'])

    // Because Read now structurally reads `next`, both `tenantScope` and `openOnly` apply to `next`!
    expect(
      Policy.allow(tighter, tighter.rules.Read, {
        row: baseTask,
        next: { ...baseTask, tenantId: 't2' },
        principal: alice,
      }),
    ).toBe(false)
    expect(
      Policy.allow(tighter, tighter.rules.Read, {
        row: baseTask,
        next: baseTask,
        principal: alice,
      }),
    ).toBe(true)

    // Passing an `always` rule in `keep` throws
    expect(() => Policy.restrict(base, { keep: [base.always.tenantScope as never] })).toThrow(
      'cannot drop always-applying rule "tenantScope"',
    )

    // Passing an `always` key in `rules` throws
    expect(() =>
      Policy.restrict(base, {
        rules: () => ({ tenantScope: Expr.lit(true) }) as never,
      }),
    ).toThrow('cannot drop always-applying rule "tenantScope"')

    // Passing an unknown rule key in `rules` throws
    expect(() =>
      Policy.restrict(base, {
        rules: () => ({ Nope: Expr.lit(true) }) as never,
      }),
    ).toThrow('unknown rule "Nope"')

    // Passing a rule key in `rules` that is not in `keep` throws
    expect(() =>
      Policy.restrict(base, {
        keep: [base.rules.Read],
        rules: () => ({ Delete: Expr.lit(true) }),
      }),
    ).toThrow('rule "Delete" is not in keep')
  })
})

describe('four-way decisions (Policy.decide, Policy.allow, Policy.can)', () => {
  it('separates Allowed, Denied(false), Denied(null), and Refused while keeping allow fail-closed', () => {
    const secretPath = Path.make<Policy.PolicyEnv<typeof Task.Type, typeof Principal.Type>, number>(
      ['row', 'secret'],
    )
    const pol = Policy.make({
      row: Task,
      principal: Principal,
      rules: ({ row, principal }) => ({
        Owner: Eq.is(row.ownerId, principal.id),
        HighSecret: Num.gt(secretPath, 5),
      }),
    })

    expect(Policy.decide(pol, pol.rules.Owner, { row: baseTask, principal: alice })).toEqual({
      _tag: 'Allowed',
    })
    expect(Policy.decide(pol, pol.rules.Owner, { row: baseTask, principal: admin })).toEqual({
      _tag: 'Denied',
      because: 'false',
    })

    // Nullable comparison yields null -> Denied('null')
    expect(
      Policy.decide(pol, pol.rules.HighSecret, {
        row: { ...baseTask, secret: null },
        principal: alice,
      }),
    ).toEqual({ _tag: 'Denied', because: 'null' })
    expect(
      Policy.allow(pol, pol.rules.HighSecret, {
        row: { ...baseTask, secret: null },
        principal: alice,
      }),
    ).toBe(false)

    // NUL byte in text causes Refusal -> Refused (and allow returns false)
    const nulDecision = Policy.decide(pol, pol.rules.Owner, {
      row: { ...baseTask, ownerId: 'u1\0bad' },
      principal: alice,
    })
    expect(nulDecision._tag).toBe('Refused')
    expect(
      Policy.allow(pol, pol.rules.Owner, {
        row: { ...baseTask, ownerId: 'u1\0bad' },
        principal: alice,
      }),
    ).toBe(false)

    // Policy.can returns Unknown when slice is missing, False(none) when denied, False(some(refusal)) when refused
    expect(Verdict.isUnknown(Policy.can(pol, pol.rules.Owner, { principal: alice }))).toBe(true)
    const canRefused = Policy.can(pol, pol.rules.Owner, {
      row: { ...baseTask, ownerId: 'u1\0bad' },
      principal: alice,
    })
    expect(Verdict.isFalse(canRefused) && Option.isSome(canRefused.witness)).toBe(true)
  })
})

describe('options parity across Policy, Sql, Drizzle & Prove (K2 class + M1)', () => {
  const hasScope = Operation.define({
    id: 'test.hasScope',
    version: 1,
    args: [Text.schema, Text.schema],
    returns: Schema.Boolean,
    claims: { total: true },
  })

  const impls = Operation.implementations(
    'scope',
    Operation.implement(hasScope, (tenant, required) => tenant === required),
  )
  const trusted = Expr.RewritePolicy.trusted
  const sqlForeign = lowerings(
    lowering(hasScope, {
      postgres: (a, b) => piece`(${a} = ${b})`,
      sqlite: (a, b) => piece`(${a} = ${b})`,
    }),
  )

  const tasksTable = pgTable('tasks', {
    id: pgText('id').notNull(),
    projectId: pgText('project_id').notNull(),
    tenantId: pgText('tenant_id').notNull(),
    ownerId: pgText('owner_id').notNull(),
    status: pgText('status').notNull(),
    locked: pgBool('locked').notNull(),
    priority: pgInt('priority').notNull(),
    note: pgText('note'),
    secret: pgInt('secret'),
  })

  it('threads implementations and rewritePolicy through decide, allow, can, Sql.toWhere, and Drizzle.toWhere', () => {
    const pol = Policy.make({
      row: Task,
      principal: Principal,
      rules: ({ row, principal }) => ({
        Scoped: Bool.and(
          hasScope(principal.tenantId, 't1'),
          Bool.or(Eq.is(row.ownerId, principal.id), hasScope(row.tenantId, principal.tenantId)),
        ),
      }),
    })

    // Missing implementation -> Refused in decide, false in allow, Unknown in can
    expect(Policy.decide(pol, pol.rules.Scoped, { row: baseTask, principal: alice })._tag).toBe(
      'Refused',
    )
    expect(Policy.allow(pol, pol.rules.Scoped, { row: baseTask, principal: alice })).toBe(false)
    expect(Verdict.isUnknown(Policy.can(pol, pol.rules.Scoped, { principal: alice }))).toBe(true)

    // With implementations -> Allowed in decide/allow, True in can
    expect(
      Policy.decide(pol, pol.rules.Scoped, { row: baseTask, principal: alice }, { foreign: impls }),
    ).toEqual({ _tag: 'Allowed' })
    expect(
      Policy.allow(pol, pol.rules.Scoped, { row: baseTask, principal: alice }, { foreign: impls }),
    ).toBe(true)
    expect(
      Verdict.isTrue(
        Policy.can(pol, pol.rules.Scoped, { row: baseTask, principal: alice }, { foreign: impls }),
      ),
    ).toBe(true)

    // Sql.toWhere (both postgres & sqlite) honors implementations + rewritePolicy (and total: totalUnder)
    for (const dialect of ['postgres', 'sqlite'] as const) {
      const lowered = Sql.toWhere(pol.rules.Scoped, {
        dialect,
        env: { principal: alice },
        foreign: sqlForeign,
        implementations: impls,
        rewritePolicy: trusted,
      })
      expect(Result.isSuccess(lowered), dialect).toBe(true)
    }

    // Drizzle.toWhere honors implementations + rewritePolicy
    const drizzleWhere = Drizzle.toWhere(pol.rules.Scoped, tasksTable, {
      dialect: 'postgres',
      env: { principal: alice },
      foreign: sqlForeign,
      implementations: impls,
      rewritePolicy: trusted,
    })
    expect(Result.isSuccess(drizzleWhere)).toBe(true)
  })

  it('lowers two-field update rules to SQL via env.next and via substituteNext in both dialects', () => {
    const pol = Policy.make({
      row: Task,
      principal: Principal,
      always: ({ row, principal }) => ({
        tenantScope: Eq.is(row.tenantId, principal.tenantId),
      }),
      rules: ({ row, next, principal }) => ({
        Update: Bool.and(Eq.is(row.ownerId, principal.id), Eq.is(next.ownerId, row.ownerId)),
      }),
    })

    for (const dialect of ['postgres', 'sqlite'] as const) {
      const withNext = Sql.toWhere(pol.rules.Update, {
        dialect,
        env: { principal: alice, next: { ...baseTask, status: 'done' } },
      })
      expect(Result.isSuccess(withNext), `${dialect} withNext`).toBe(true)

      const substituted = Policy.substituteNext(pol.rules.Update, { status: Expr.lit('done') })
      const inStmt = Sql.toWhere(substituted, {
        dialect,
        env: { principal: alice },
      })
      expect(Result.isSuccess(inStmt), `${dialect} inStmt`).toBe(true)
    }
  })
})

describe('scoped related-row folds (Policy.readable, Policy.allRows, Row 205, H3, H4)', () => {
  const taskSecretPath = Path.make<
    Policy.PolicyEnv<typeof Task.Type, typeof Principal.Type>,
    number
  >(['row', 'secret'])
  const TaskPolicy = Policy.make({
    row: Task,
    principal: Principal,
    always: ({ row, principal }) => ({
      tenantScope: Eq.is(row.tenantId, principal.tenantId),
    }),
    rules: ({ row, principal }) => ({
      Read: Eq.is(row.ownerId, principal.id),
      ReadNullableSecret: Num.gt(taskSecretPath, 5),
      Update: Eq.is(row.ownerId, principal.id),
    }),
  })

  it('rejects unscoped related-row folds, double-wrapping, empty disclosures, and next/input read rules', () => {
    // Unscoped fold in rules throws
    expect(() =>
      Policy.make({
        row: Project,
        principal: Principal,
        rules: ({ row }) => ({
          HasTasks: Num.gt(Relation.count(row, projectTasks), 0),
        }),
      }),
    ).toThrow('without Policy.readable or Policy.allRows')

    // Unscoped fold in always throws
    expect(() =>
      Policy.make({
        row: Project,
        principal: Principal,
        always: ({ row }) => ({
          nonEmpty: Num.gt(Relation.count(row, projectTasks), 0),
        }),
        rules: () => ({ Read: Expr.lit(true) }),
      }),
    ).toThrow('without Policy.readable or Policy.allRows')

    // Double-wrapping throws
    const scoped = Policy.readable(projectTasks, TaskPolicy, TaskPolicy.rules.Read)
    expect(() => Policy.allRows(scoped as never, { disclosure: 'override' })).toThrow(
      'already scoped',
    )
    expect(() => Policy.readable(scoped as never, TaskPolicy, TaskPolicy.rules.Read)).toThrow(
      'already scoped',
    )

    // Empty / whitespace disclosure throws
    expect(() => Policy.allRows(projectTasks, { disclosure: '   ' })).toThrow(
      'disclosure must be a non-empty string',
    )

    // Rule reading `next` or `input` rejected by Policy.readable
    const NextPolicy = Policy.make({
      row: Task,
      principal: Principal,
      input: TransferInput,
      rules: ({ row, next, input }) => ({
        NeedsNext: Eq.is(next.ownerId, row.ownerId),
        NeedsInput: Num.gt(input.amount, 0),
      }),
    })
    expect(() => Policy.readable(projectTasks, NextPolicy, NextPolicy.rules.NeedsNext)).toThrow(
      'reads "next" or "input"',
    )
    expect(() => Policy.readable(projectTasks, NextPolicy, NextPolicy.rules.NeedsInput)).toThrow(
      'reads "next" or "input"',
    )
  })

  it('guarantees two-world non-interference across count, any, every, sum, min, max, the, countDistinct (including null readRule)', () => {
    const readableTasks = Policy.readable(
      projectTasks,
      TaskPolicy,
      TaskPolicy.rules.ReadNullableSecret,
    )

    const ProjectPolicy = Policy.make({
      row: Project,
      principal: Principal,
      rules: ({ row }) => ({
        CountOne: Eq.is(Relation.count(row, readableTasks), 1),
        AnyOpen: Relation.any(row, readableTasks, each => Eq.is(each.status, 'open')),
        EveryOpen: Relation.every(row, readableTasks, each => Eq.is(each.status, 'open')),
        SumThree: Eq.is(
          Relation.sum(row, readableTasks, each => each.priority),
          3,
        ),
        MinThree: Eq.is(
          Relation.min(row, readableTasks, each => each.priority),
          3,
        ),
        MaxThree: Eq.is(
          Relation.max(row, readableTasks, each => each.priority),
          3,
        ),
        TheId: Eq.is(
          Relation.the(row, readableTasks, each => each.id),
          'task-1',
        ),
        DistinctOne: Eq.is(
          Relation.countDistinct(row, readableTasks, each => each.status),
          1,
        ),
      }),
    })

    const visibleTask = {
      ...baseTask,
      id: 'task-1',
      secret: 10,
      status: 'open' as const,
      priority: 3,
    }
    // Hidden task 1: readRule evaluates to `false` (secret=1 <= 5), status='done', priority=999
    const hiddenFalse = {
      ...baseTask,
      id: 'task-2',
      secret: 1,
      status: 'done' as const,
      priority: 999,
    }
    // Hidden task 2: readRule evaluates to `null` (secret=null) — tests Opt.coalesce(reboundReadRule, false) so `every` does NOT fail!
    const hiddenNull = {
      ...baseTask,
      id: 'task-3',
      secret: null,
      status: 'done' as const,
      priority: 0,
    }
    // Hidden task 3: wrong tenant (`always` excludes it even though secret=10)
    const hiddenTenant = {
      ...baseTask,
      id: 'task-4',
      tenantId: 't2',
      secret: 10,
      status: 'done' as const,
      priority: 100,
    }

    const world1 = Relation.withRows(baseProject, projectTasks, [visibleTask])
    const world2 = Relation.withRows(baseProject, projectTasks, [
      visibleTask,
      hiddenFalse,
      hiddenNull,
      hiddenTenant,
    ])

    for (const rule of Object.values(ProjectPolicy.rules)) {
      const d1 = Policy.decide(ProjectPolicy, rule, { row: world1, principal: alice })
      const d2 = Policy.decide(ProjectPolicy, rule, { row: world2, principal: alice })
      expect(d1, `${rule.name} world1`).toEqual({ _tag: 'Allowed' })
      expect(d2, `${rule.name} world2`).toEqual(d1)
    }
  })

  it('rebinds Node.Opaque inside Policy.readable to each related row, not the outer row (H4)', () => {
    const taskEnv = Path.forEnv({ row: Task, principal: Principal })
    const opaqueTaskRead = Expr.opaque<
      { readonly row: typeof Task.Type; readonly principal: typeof Principal.Type },
      boolean
    >(
      { name: 'taskOwnerOpaque', reads: [taskEnv.row.ownerId, taskEnv.principal.id] },
      env => env.row.ownerId === env.principal.id,
    )

    const OpaqueTaskPolicy = Policy.make({
      row: Task,
      principal: Principal,
      rules: () => ({ Read: opaqueTaskRead }),
    })

    const ProjectPolicy = Policy.make({
      row: Project,
      principal: Principal,
      rules: ({ row }) => ({
        HasReadable: Num.gt(
          Relation.count(
            row,
            Policy.readable(projectTasks, OpaqueTaskPolicy, OpaqueTaskPolicy.rules.Read),
          ),
          0,
        ),
      }),
    })

    // Outer project is owned by alice (`u1`), but its only task is owned by `u2`!
    // If Opaque mistakenly read the outer project row, it would falsely count the task.
    const projWithForeignTask = Relation.withRows(baseProject, projectTasks, [
      { ...baseTask, ownerId: 'u2' },
    ])
    expect(
      Policy.allow(ProjectPolicy, ProjectPolicy.rules.HasReadable, {
        row: projWithForeignTask,
        principal: alice,
      }),
    ).toBe(false)

    // Now add a task owned by alice -> counted!
    const projWithOwnTask = Relation.withRows(baseProject, projectTasks, [
      { ...baseTask, ownerId: 'u2' },
      { ...baseTask, id: 'task-2', ownerId: 'u1' },
    ])
    expect(
      Policy.allow(ProjectPolicy, ProjectPolicy.rules.HasReadable, {
        row: projWithOwnTask,
        principal: alice,
      }),
    ).toBe(true)
  })

  it('propagates FoldScope across 2-level nested Policy.readable, Policy.onNext, and collects AllRows disclosures transitively (H3)', () => {
    const CommentPolicy = Policy.make({
      row: Comment,
      principal: Principal,
      rules: ({ row }) => ({
        Read: Bool.not(row.hidden),
      }),
    })

    const NestedTaskPolicy = Policy.make({
      row: Task,
      principal: Principal,
      rules: ({ row }) => ({
        Read: Bool.and(
          Num.gt(
            Relation.count(
              row,
              Policy.readable(taskComments, CommentPolicy, CommentPolicy.rules.Read),
            ),
            0,
          ),
          Num.gte(
            Relation.count(
              row,
              Policy.allRows(taskComments, {
                disclosure: 'total comment count for task visibility',
              }),
            ),
            1,
          ),
        ),
      }),
    })

    const NestedProjectPolicy = Policy.make({
      row: Project,
      principal: Principal,
      rules: ({ row }) => {
        const hasVisibleTasks = Num.gt(
          Relation.count(
            row,
            Policy.readable(projectTasks, NestedTaskPolicy, NestedTaskPolicy.rules.Read),
          ),
          0,
        )
        return {
          Read: hasVisibleTasks,
          Update: Policy.onNext(hasVisibleTasks),
        }
      },
    })

    // Transitive AllRows disclosure collected on both Read and Update
    expect(NestedProjectPolicy.disclosures).toEqual(
      expect.arrayContaining([
        {
          rule: 'Read',
          relation: 'taskComments',
          disclosure: 'total comment count for task visibility',
        },
        {
          rule: 'Update',
          relation: 'taskComments',
          disclosure: 'total comment count for task visibility',
        },
      ]),
    )

    // 2-level evaluation: task with only hidden comment is NOT visible
    const taskHiddenOnly = Relation.withRows(baseTask, taskComments, [
      { id: 'c1', taskId: 'task-1', tenantId: 't1', authorId: 'u2', hidden: true },
    ])
    const projHidden = Relation.withRows(baseProject, projectTasks, [taskHiddenOnly])
    expect(
      Policy.allow(NestedProjectPolicy, NestedProjectPolicy.rules.Read, {
        row: projHidden,
        principal: alice,
      }),
    ).toBe(false)

    // Task with one visible comment IS visible
    const taskVisible = Relation.withRows(baseTask, taskComments, [
      { id: 'c1', taskId: 'task-1', tenantId: 't1', authorId: 'u2', hidden: false },
    ])
    const projVisible = Relation.withRows(baseProject, projectTasks, [taskVisible])
    expect(
      Policy.allow(NestedProjectPolicy, NestedProjectPolicy.rules.Read, {
        row: projVisible,
        principal: alice,
      }),
    ).toBe(true)

    // SQL lowering of Policy.readable works in both postgres and sqlite
    const readableOnly = Policy.make({
      row: Project,
      principal: Principal,
      rules: ({ row }) => ({
        Read: Num.gt(
          Relation.count(row, Policy.readable(projectTasks, TaskPolicy, TaskPolicy.rules.Read)),
          0,
        ),
      }),
    })
    for (const dialect of ['postgres', 'sqlite'] as const) {
      const sqlWhere = Sql.toWhere(readableOnly.rules.Read, {
        dialect,
        table: 'projects',
        env: { principal: alice },
        relations: [[projectTasks, { table: 'tasks', foreignKey: 'project_id', key: 'id' }]],
      })
      expect(Result.isSuccess(sqlWhere), dialect).toBe(true)
    }
  })
})

describe('Tier 3 & Z3 static checks with always, next & input slices', () => {
  it('checks implication and consistency over always, next, and input in Policy.check* and Prove.policy*', async () => {
    const pol = Policy.make({
      row: Task,
      principal: Principal,
      input: TransferInput,
      always: ({ row }) => ({
        openOnly: Eq.is(row.status, 'open'),
      }),
      rules: ({ row, next, principal, input }) => ({
        Read: Num.gte(row.priority, 1),
        Update: Bool.and(
          Num.gte(row.priority, 5),
          Bool.and(Eq.is(next.ownerId, row.ownerId), Num.lte(input.amount, principal.limit)),
        ),
        DeadInput: Num.lte(input.amount, 0),
        DeadNext: Bool.and(Eq.is(next.status, 'open'), Eq.is(next.status, 'done')),
      }),
    })

    // Tier 3 synchronous checks
    expect(Verdict.isTrue(Policy.checkImplication(pol, pol.rules.Update, pol.rules.Read))).toBe(
      true,
    )
    expect(Verdict.isFalse(Policy.checkConsistent(pol, pol.rules.DeadInput))).toBe(true)
    expect(Verdict.isFalse(Policy.checkConsistent(pol, pol.rules.DeadNext))).toBe(true)

    // Tier 4 Z3 checks (also testing string-equality always + next + input)
    const strPol = Policy.make({
      row: Task,
      principal: Principal,
      input: TransferInput,
      always: ({ row, principal }) => ({
        tenantScope: Eq.is(row.tenantId, principal.tenantId),
      }),
      rules: ({ row, next, principal, input }) => ({
        Read: Eq.is(row.ownerId, principal.id),
        Update: Bool.and(
          Eq.is(row.ownerId, principal.id),
          Bool.and(Eq.is(next.ownerId, row.ownerId), Num.lte(input.amount, principal.limit)),
        ),
        DeadInput: Num.lte(input.amount, 0),
      }),
    })
    expect(
      Verdict.isTrue(
        await Effect.runPromise(
          Prove.policyImplies(strPol, strPol.rules.Update, strPol.rules.Read),
        ),
      ),
    ).toBe(true)
    expect(
      Verdict.isTrue(await Effect.runPromise(Prove.policyConsistent(strPol, strPol.rules.Update))),
    ).toBe(true)
    expect(
      Verdict.isFalse(
        await Effect.runPromise(Prove.policyConsistent(strPol, strPol.rules.DeadInput)),
      ),
    ).toBe(true)
  }, 30_000)
})
