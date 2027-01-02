import { Arr, Path } from '@doeixd/metakit'
import { Effect, Option, Redacted, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Eq from '../src/ops/eq.js'
import * as Expr from '../src/expr.js'
import * as History from '../src/history.js'
import * as Kept from '../src/kept.js'
import * as Kit from '../src/kit.js'
import * as Language from '../src/language.js'
import * as Machine from '../src/machine.js'
import * as Num from '../src/ops/num.js'
import * as Operation from '../src/operation.js'
import * as Ord from '../src/ops/ord.js'
import * as Policy from '../src/policy.js'
import * as Relation from '../src/relation.js'
import * as Tooling from '../src/tooling.js'
import * as Transition from '../src/transition.js'

const Account = Schema.Struct({
  id: Schema.String,
  balance: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
})
const Principal = Schema.Struct({
  userId: Schema.String,
  role: Schema.Literals(['admin', 'user']),
})
const Amount = Schema.Struct({
  amount: Schema.Int.check(Schema.isGreaterThan(0)),
})
const Withdrawn = Schema.TaggedStruct('Withdrawn', {
  amount: Schema.Int.check(Schema.isGreaterThan(0)),
})

const run = <A, E>(eff: Effect.Effect<A, E>): Promise<A> => Effect.runPromise(eff)

describe('W9 Bout 3: context, 7-state ClaimStatus obligations, and pure formatters', () => {
  const withdrawContract = Transition.contract({ state: Account, input: Amount })
    .requires(({ state, input }) => Ord.lte(input.amount, state.balance))
    .emits(Withdrawn)
    .ensures(({ state, input, next }) => Eq.is(next.balance, Num.sub(state.balance, input.amount)))

  const withdrawHistory = History.authorContract(withdrawContract, { id: 'acc-1', balance: 100 })
    .send(
      { amount: 40 },
      History.Expect.admitted({
        predicates: [({ next }) => Eq.is(next.balance, 60)],
      }),
    )
    .done()
  const contractWithHistory = withdrawContract.withHistory(withdrawHistory)

  const withdrawImpl = contractWithHistory.implement({
    apply: ({ state, input }) => [Transition.add(state.balance, Num.neg(input.amount))],
    emits: ({ input }) => [Transition.emit('Withdrawn', { amount: input.amount })],
  })

  const accountMachine = Machine.make({
    state: Account,
    transitions: { Withdraw: withdrawImpl },
  })
  const machineHistory = History.author(accountMachine, { id: 'acc-1', balance: 50 })
    .send(accountMachine.transitions.Withdraw, { amount: 10 }, History.Expect.admitted())
    .done()

  const feeOp = Operation.define({
    id: 'billing/fee',
    version: 1,
    args: [Schema.Int],
    returns: Schema.Int,
    nulls: 'strict',
    claims: { idempotent: true },
  })

  const billingLang = Language.make({ billing: { fee: feeOp } })

  const Item = Schema.Struct({ accountId: Schema.String, price: Schema.Int })
  const accountItems = Relation.define({
    name: 'accountItems',
    from: Item,
    by: item => item.accountId,
    to: Account,
    key: acct => acct.id,
  })

  const accountPolicy = Policy.make({
    row: Account,
    principal: Principal,
    always: ({ row }) => ({ nonNegative: Ord.gte(row.balance, 0) }),
    rules: ({ row, principal }) => ({
      read: Eq.is(row.id, principal.userId),
      audit: Eq.is(
        Relation.count(row, Policy.allRows(accountItems, { disclosure: 'count-only' }), i =>
          Ord.gt(i.price, 0),
        ),
        0,
      ),
    }),
  })

  const fallbackKept = Kept.pipe(
    Schema.Array(Account),
    Kept.fallback<Schema.Schema.Type<typeof Account>, Schema.Schema.Type<typeof Account>>({
      name: 'custom-filter',
      reason: 'host-only',
      keyOf: r => r.id,
      compute: rows => rows,
    }),
  )

  const canWithdraw = Expr.in({ state: Account }, ({ state }) => Ord.gt(state.balance, 0))

  it('builds complete DefinitionContext via context() and contextById() with contract, histories, facts, edges, and diagnostics', async () => {
    const origin = { uri: 'file:///account.ts', line: 12, column: 3 }
    const Defs = Kit.refs('Account', {
      withdrawContract: contractWithHistory,
      withdrawImpl,
      accountMachine,
      canWithdraw,
      feeOp,
      billingLang,
      accountItems,
      accountPolicy,
      fallbackKept,
    })

    const entries = [
      Tooling.Definition.transitionContract(Defs.withdrawContract, {
        origin,
        description: 'Withdraw funds contract',
      }),
      Tooling.Definition.transition(Defs.withdrawImpl, { implements: Defs.withdrawContract }),
      Tooling.Definition.machine(Defs.accountMachine, { histories: [machineHistory] }),
      Tooling.Definition.expr(Defs.canWithdraw),
      Tooling.Definition.operation(Defs.feeOp),
      Tooling.Definition.language(Defs.billingLang),
      Tooling.Definition.relation(Defs.accountItems),
      Tooling.Definition.policy(Defs.accountPolicy),
      Tooling.Definition.kept(Defs.fallbackKept),
    ]

    const index = await run(Tooling.makeIndex(entries))

    const contractCtx = await run(Tooling.context(index, Defs.withdrawContract))
    const contractCtxById = await run(Tooling.contextById(index, Defs.withdrawContract.address))
    expect(contractCtxById).toEqual(contractCtx)

    expect(contractCtx.id).toBe(Defs.withdrawContract.address)
    expect(contractCtx.kind).toBe('transition-spec')
    expect(Option.isSome(contractCtx.fingerprint)).toBe(true)
    expect(Option.isSome(contractCtx.contractHash)).toBe(true)
    expect(contractCtx.portable).toBe(true)
    expect(contractCtx.origin).toEqual(Option.some(origin))
    expect(contractCtx.description).toEqual(Option.some('Withdraw funds contract'))
    expect(contractCtx.diagnostics).toEqual([]) // MK005 suppressed because withdrawImpl implements it
    expect(contractCtx.histories).toEqual([
      { label: 'contract:authored:0', mode: 'authored', steps: 1, hash: Option.none() },
    ])
    expect(Tooling.ContractSummary.$is('TransitionContract')(contractCtx.contract)).toBe(true)
    if (Tooling.ContractSummary.$is('TransitionContract')(contractCtx.contract)) {
      expect(contractCtx.contract.requiresCount).toBe(1)
      expect(contractCtx.contract.ensuresCount).toBe(1)
      expect(contractCtx.contract.emits).toEqual(Option.some(['Withdrawn']))
      expect(contractCtx.contract.implementedBy).toEqual([Defs.withdrawImpl.address])
    }
    expect(
      contractCtx.dependedOnBy.some(
        e =>
          e.id === Defs.withdrawImpl.address && e.relation === Tooling.EdgeKind.ImplementsContract,
      ),
    ).toBe(true)
    expect(
      contractCtx.facts.some(
        f => f.relation === Tooling.FactKind.ReadsPath && f.target === 'state.balance',
      ),
    ).toBe(true)

    const machineCtx = await run(index.context(Defs.accountMachine))
    expect(machineCtx.histories).toEqual([
      { label: 'attached:authored:0', mode: 'authored', steps: 1, hash: Option.none() },
    ])
    expect(Tooling.ContractSummary.$is('Machine')(machineCtx.contract)).toBe(true)
    expect(
      machineCtx.dependsOn.some(
        e => e.id === Defs.withdrawImpl.address && e.relation === Tooling.EdgeKind.ContainsArm,
      ),
    ).toBe(true)

    const keptCtx = await run(index.context(Defs.fallbackKept))
    expect(keptCtx.portable).toBe(false)
    expect(keptCtx.unknownReasons).toContain('fallback-op')
    expect(keptCtx.diagnostics.some(d => d.code === 'MK003')).toBe(true)
    expect(Tooling.ContractSummary.$is('Kept')(keptCtx.contract)).toBe(true)
    if (Tooling.ContractSummary.$is('Kept')(keptCtx.contract)) {
      expect(keptCtx.contract.hasFallback).toBe(true)
    }

    const opCtx = await run(index.context(Defs.feeOp))
    expect(opCtx.unknownReasons).toContain('primitive-op')
    expect(Tooling.ContractSummary.$is('Operation')(opCtx.contract)).toBe(true)
    if (Tooling.ContractSummary.$is('Operation')(opCtx.contract)) {
      expect(opCtx.contract.derived).toBe(false)
      expect(opCtx.contract.claims).toEqual(['idempotent'])
    }

    const policyCtx = await run(index.context(Defs.accountPolicy))
    expect(Tooling.ContractSummary.$is('Policy')(policyCtx.contract)).toBe(true)
    if (Tooling.ContractSummary.$is('Policy')(policyCtx.contract)) {
      expect(policyCtx.contract.always).toEqual(['nonNegative'])
      expect(policyCtx.contract.rules).toEqual(['audit', 'read'])
      expect(policyCtx.contract.disclosures).toHaveLength(1)
    }

    const relCtx = await run(index.context(Defs.accountItems))
    expect(Tooling.ContractSummary.$is('Relation')(relCtx.contract)).toBe(true)
    if (Tooling.ContractSummary.$is('Relation')(relCtx.contract)) {
      expect(relCtx.contract.typed).toBe(true)
      expect(relCtx.contract.by).toEqual(Option.some('accountId'))
      expect(relCtx.contract.key).toEqual(Option.some('id'))
    }

    const langCtx = await run(index.context(Defs.billingLang))
    expect(Tooling.ContractSummary.$is('Language')(langCtx.contract)).toBe(true)
    if (Tooling.ContractSummary.$is('Language')(langCtx.contract)) {
      expect(langCtx.contract.families).toEqual(['billing'])
      expect(langCtx.contract.operationCount).toBe(1)
    }

    const missing = await Effect.runPromiseExit(Tooling.contextById(index, 'Missing.ref'))
    expect(missing._tag).toBe('Failure')
  })

  it('merges static 7-state ClaimStatus obligations with evidence records and filters by ref', async () => {
    const Defs = Kit.refs('Account', {
      withdrawContract,
      withdrawImpl,
      feeOp,
      accountPolicy,
      fallbackKept,
    })

    const entries = [
      Tooling.Definition.transitionContract(Defs.withdrawContract),
      Tooling.Definition.transition(Defs.withdrawImpl, { implements: Defs.withdrawContract }),
      Tooling.Definition.operation(Defs.feeOp),
      Tooling.Definition.policy(Defs.accountPolicy),
      Tooling.Definition.kept(Defs.fallbackKept),
    ]

    const index = await run(Tooling.makeIndex(entries))

    const staticReport = await run(index.obligations())
    expect(staticReport.counts.Unimplemented).toBe(0)
    expect(staticReport.counts.Unknown).toBe(1) // contract:implements -> not-yet-verified
    expect(staticReport.counts.Trusted).toBe(3) // primitive op + policy disclosure + fallback kept

    const evidence: ReadonlyArray<Tooling.ObligationClaim> = [
      {
        id: Defs.withdrawContract.address,
        kind: 'transition-spec',
        claim: 'contract:implements',
        status: Tooling.ClaimStatus.Proven({
          tier: 'z3',
          solver: Option.some({ backend: 'z3', encoding: 'smt2' }),
          reused: false,
          assumptions: [],
        }),
        origin: Option.none(),
      },
      {
        id: Defs.withdrawContract.address,
        kind: 'transition-spec',
        claim: 'history:contract:authored:0',
        status: Tooling.ClaimStatus.Tested({
          histories: ['contract:authored:0'],
          seeds: [42],
          passed: true,
          detail: Option.none(),
        }),
        origin: Option.none(),
      },
      {
        id: Defs.withdrawImpl.address,
        kind: 'transition',
        claim: 'ensures:0',
        status: Tooling.ClaimStatus.Refuted({
          witness: Option.some({ balance: 0 }),
          reproducer: Option.some('Transition.run(...)'),
          violated: ['ensures:0'],
        }),
        origin: Option.none(),
      },
    ]

    const merged = await run(index.obligations({ evidence }))
    expect(merged.counts.Unknown).toBe(0) // replaced by Proven evidence
    expect(merged.counts.Proven).toBe(1)
    expect(merged.counts.Tested).toBe(1)
    expect(merged.counts.Refuted).toBe(1)
    expect(merged.counts.Trusted).toBe(3)

    const filtered = await run(index.obligations({ ref: Defs.withdrawContract, evidence }))
    expect(filtered.claims.every(c => c.id === Defs.withdrawContract.address)).toBe(true)
    expect(filtered.counts.Refuted).toBe(0) // withdrawImpl evidence excluded
    expect(filtered.counts.Proven).toBe(1)
    expect(filtered.counts.Tested).toBe(1)
  })

  it('formats context, obligations, verify, and diff as text and clean JSON without Option/Ref internals', async () => {
    const Defs = Kit.refs('Account', {
      withdrawContract: contractWithHistory,
      withdrawImpl,
    })
    const entries = [
      Tooling.Definition.transitionContract(Defs.withdrawContract),
      Tooling.Definition.transition(Defs.withdrawImpl, { implements: Defs.withdrawContract }),
    ]
    const index = await run(Tooling.makeIndex(entries))
    const ctx = await run(index.context(Defs.withdrawContract))

    const ctxText = Tooling.formatContext(ctx)
    expect(ctxText).toContain(Defs.withdrawContract.address)
    expect(ctxText).toContain('Contract:')
    expect(ctxText).toContain('Histories:')
    expect(ctxText).toContain('Facts:')
    expect(ctxText).toContain('Depended on by:')

    const ctxJsonRaw = Tooling.formatContext(ctx, { json: true })
    expect(ctxJsonRaw).not.toContain('"_id":"Option"')
    expect(ctxJsonRaw).not.toContain('"_id": "Option"')
    const ctxJson = JSON.parse(ctxJsonRaw)
    expect(ctxJson.id).toBe(Defs.withdrawContract.address)
    expect(ctxJson.origin).toBeNull()
    expect(ctxJson.facts.every((f: { relation: unknown }) => typeof f.relation === 'string')).toBe(
      true,
    )
    expect(ctxJson.dependedOnBy[0].relation).toBe('ImplementsContract')

    const obs = await run(index.obligations())
    const obsText = Tooling.formatObligations(obs)
    expect(obsText).toContain('Obligations: 1 total')
    expect(obsText).toContain('[Unknown]')
    expect(obsText).toContain('not-yet-verified')

    const obsJson = JSON.parse(Tooling.formatObligations(obs, { json: true }))
    expect(obsJson.counts.Unknown).toBe(1)
    expect(obsJson.claims[0].status._tag).toBe('Unknown')
    expect(obsJson.claims[0].origin).toBeNull()

    const verifyReport: Tooling.VerifyReport = {
      ok: false,
      timedOut: true,
      durationMs: 123,
      diagnostics: [
        {
          code: 'MK005',
          severity: 'warning',
          id: Defs.withdrawContract.address,
          message: 'unimplemented',
          origin: Option.none(),
        },
      ],
      obligations: obs,
    }
    const verifyText = Tooling.formatVerify(verifyReport)
    expect(verifyText).toContain('Verify: FAIL [TIMED OUT] (123ms)')
    expect(verifyText).toContain('MK005')

    const verifyJson = JSON.parse(Tooling.formatVerify(verifyReport, { json: true }))
    expect(verifyJson.ok).toBe(false)
    expect(verifyJson.timedOut).toBe(true)
    expect(verifyJson.durationMs).toBe(123)
    expect(verifyJson.diagnostics[0].origin).toBeNull()

    const m1 = await run(
      Tooling.manifest([Tooling.Definition.transitionContract(Defs.withdrawContract)]),
    )
    const m2 = await run(Tooling.manifest(entries))
    const manifestDiff = Tooling.semanticDiff(m1, m2)

    const diffText = Tooling.formatDiff(manifestDiff)
    expect(diffText).toContain('Diff:')
    expect(diffText).toContain('Added:')

    const diffReport: Tooling.FormattableDiffReport = {
      diff: manifestDiff,
      directions: [
        {
          id: Defs.withdrawImpl.address,
          kind: 'transition',
          direction: { _tag: 'Stronger' },
          details: { when: { _tag: 'Unknown', reason: 'timeout' } },
        },
      ],
    }
    const diffReportText = Tooling.formatDiff(diffReport)
    expect(diffReportText).toContain('Semantic directions:')
    expect(diffReportText).toContain('Stronger')
    expect(diffReportText).toContain('Unknown(timeout)')

    const diffReportJson = JSON.parse(Tooling.formatDiff(diffReport, { json: true }))
    expect(diffReportJson.directions[0].direction).toEqual({ _tag: 'Stronger' })
    expect(diffReportJson.directions[0].details.when).toEqual({
      _tag: 'Unknown',
      reason: 'timeout',
    })
  })

  it('scrubs runtime Redacted values, BigInts, and circular references in sanitizer and formatters', () => {
    const secret = Redacted.make('top-secret-password-999')
    const shared = { tag: 'shared-leaf' }
    const circular: Record<string, unknown> = {
      secret,
      nested: { token: Redacted.make('nested-jwt'), count: 9007199254740993n },
      sharedA: shared,
      sharedB: shared,
      optSome: Option.some(secret),
      optNone: Option.none(),
      badNum: Number.NaN,
      set: new Set([1n, secret]),
    }
    circular['self'] = circular

    const sanitized = Tooling.sanitizeForJson(circular) as Record<string, unknown>
    expect(sanitized['secret']).toEqual(Tooling.REDACTED_MARKER)
    expect(sanitized['nested']).toEqual({
      token: Tooling.REDACTED_MARKER,
      count: '9007199254740993',
    })
    expect(sanitized['sharedA']).toEqual({ tag: 'shared-leaf' })
    expect(sanitized['sharedB']).toEqual({ tag: 'shared-leaf' })
    expect(sanitized['self']).toBe('[Circular]')
    expect(sanitized['optSome']).toEqual(Tooling.REDACTED_MARKER)
    expect(sanitized['optNone']).toBeNull()
    expect(sanitized['badNum']).toBe('NaN')
    expect(sanitized['set']).toEqual(['1', Tooling.REDACTED_MARKER])

    const report: Tooling.ObligationsReport = {
      counts: Tooling.countClaimStatuses([]),
      claims: [
        {
          id: '["Auth","login"]',
          kind: 'transition',
          claim: 'ensures:0',
          status: Tooling.ClaimStatus.Refuted({
            witness: Option.some(circular),
            reproducer: Option.none(),
            violated: ['ensures:0'],
          }),
          origin: Option.none(),
        },
      ],
    }

    const textOut = Tooling.formatObligations(report)
    const jsonOut = Tooling.formatObligations(report, { json: true })
    expect(textOut).not.toContain('top-secret-password-999')
    expect(textOut).not.toContain('nested-jwt')
    expect(textOut).toContain('metakit/Redacted')
    expect(jsonOut).not.toContain('top-secret-password-999')
    expect(jsonOut).not.toContain('nested-jwt')
    const parsed = JSON.parse(jsonOut)
    expect(parsed.claims[0].status.witness.secret).toEqual(Tooling.REDACTED_MARKER)
    expect(parsed.claims[0].status.witness.self).toBe('[Circular]')
  })
})
it('a kept selection that rescans a tuple still exposes its terms', async () => {
  const Row = Schema.Struct({ n: Schema.Number })
  const { xs } = Path.from(Schema.Struct({ xs: Schema.Tuple([Row, Row]) }))
  const kept = Kept.fromExpr(Arr.keep(xs, r => Eq.is(r.n, 2))).pipeline
  const defs = Kit.refs('TupleSelection', { kept })
  const index = await run(Tooling.makeIndex([Tooling.Definition.kept(defs.kept)]))
  const ctx = await run(index.context(defs.kept))
  expect(ctx.portable).toBe(true)
  expect(Option.isSome(ctx.fingerprint)).toBe(true)
  expect(ctx.unknownReasons).not.toContain('fallback-op')
  expect(ctx.contract).toMatchObject({ _tag: 'Kept', hasFallback: false })
})
