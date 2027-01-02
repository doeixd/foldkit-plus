import { Effect, Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Artifact from '../src/artifact.js'
import * as Eq from '../src/ops/eq.js'
import * as Expr from '../src/expr.js'
import * as Kit from '../src/kit.js'
import * as Num from '../src/ops/num.js'
import * as Ord from '../src/ops/ord.js'
import * as Tooling from '../src/tooling.js'
import * as Transition from '../src/transition.js'

const Account = Schema.Struct({
  balance: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
})
const Amount = Schema.Struct({
  amount: Schema.Int.check(Schema.isGreaterThan(0)),
})
const Withdrawn = Schema.TaggedStruct('Withdrawn', {
  amount: Schema.Int.check(Schema.isGreaterThan(0)),
})

const run = <A, E>(eff: Effect.Effect<A, E>): Promise<A> => Effect.runPromise(eff)

describe('Tooling.obligations & MK005 (W12 item 64 phase 5)', () => {
  const withdrawContract = Transition.contract({ state: Account, input: Amount })
    .requires(({ state, input }) => Ord.lte(input.amount, state.balance))
    .emits(Withdrawn)
    .ensures(({ state, input, next }) => Eq.is(next.balance, Num.sub(state.balance, input.amount)))

  const withdrawImpl = withdrawContract.implement({
    apply: ({ state, input }) => [Transition.add(state.balance, Num.neg(input.amount))],
    emits: ({ input }) => [Transition.emit('Withdrawn', { amount: input.amount })],
  })

  it('reports body-less TransitionContract as Unimplemented in obligations and MK005 in diagnostics', async () => {
    const origin = { uri: 'file:///account.ts', line: 10, column: 1 }
    const Defs = Kit.refs('Account', {
      withdraw: withdrawContract,
      withdrawImpl,
    })
    const entries = [
      Tooling.Definition.transitionContract(Defs.withdraw, { origin }),
      Tooling.Definition.transition(Defs.withdrawImpl),
    ]

    const index = await run(Tooling.makeIndex(entries))
    const info = await run(index.definition(Defs.withdraw))
    const expectedFp = await run(Artifact.transitionSpecFingerprint(withdrawContract))

    expect(info.kind).toBe('transition-spec')
    expect(info.writes).toEqual([])
    expect(info.reads).toContain('state.balance')
    expect(info.reads).toContain('input.amount')
    expect(info.reads).toContain('next.balance')
    expect(info.fingerprint).toEqual(Option.some(expectedFp))

    const diags = await run(index.diagnostics())
    const mk005 = diags.filter(d => d.code === 'MK005')
    expect(mk005).toHaveLength(1)
    expect(mk005[0]?.id).toBe(Defs.withdraw.address)
    expect(mk005[0]?.severity).toBe('warning')
    expect(mk005[0]?.origin).toEqual(Option.some(origin))

    const obs = await run(Tooling.obligations(entries))
    expect(obs.claims).toHaveLength(1)
    expect(obs.counts.Unimplemented).toBe(1)
    expect(obs.claims[0]?.id).toBe(Defs.withdraw.address)
    expect(obs.claims[0]?.kind).toBe('transition-spec')
    expect(obs.claims[0]?.claim).toBe('contract:implements')
    expect(obs.claims[0]?.origin).toEqual(Option.some(origin))
    expect(Tooling.ClaimStatus.$is('Unimplemented')(obs.claims[0]!.status)).toBe(true)

    const implObs = await run(index.obligations({ ref: Defs.withdrawImpl }))
    expect(implObs.claims).toEqual([])
  })

  it('suppresses MK005 and Unimplemented when a Transition declares implements, emitting Unknown(not-yet-verified)', async () => {
    const Defs = Kit.refs('Account', {
      withdraw: withdrawContract,
      withdrawImpl,
    })
    const entries = [
      Tooling.Definition.transitionContract(Defs.withdraw),
      Tooling.Definition.transition(Defs.withdrawImpl, { implements: Defs.withdraw }),
    ]
    const index = await run(Tooling.makeIndex(entries))
    const diags = await run(index.diagnostics())
    expect(diags.filter(d => d.code === 'MK005')).toEqual([])
    const obs = await run(Tooling.obligations(entries))
    expect(obs.claims.filter(o => Tooling.ClaimStatus.$is('Unimplemented')(o.status))).toEqual([])
    expect(obs.counts.Unknown).toBe(1)
    const unknownClaim = obs.claims.find(
      o => o.id === Defs.withdraw.address && o.claim === 'contract:implements',
    )
    expect(unknownClaim).toBeDefined()
    expect(Tooling.ClaimStatus.$is('Unknown')(unknownClaim!.status)).toBe(true)
    if (Tooling.ClaimStatus.$is('Unknown')(unknownClaim!.status)) {
      expect(unknownClaim!.status.reason).toBe('not-yet-verified')
    }

    // Tooling.obligations also accepts a pre-built SemanticIndexService directly
    const obsFromIndex = await run(Tooling.obligations(index))
    expect(obsFromIndex).toEqual(obs)
    const filteredFromIndex = await run(Tooling.obligations(index, { ref: Defs.withdraw }))
    expect(filteredFromIndex.counts.Unknown).toBe(1)
    expect(filteredFromIndex.counts.Unimplemented).toBe(0)
  })

  it('rejects a definition value passed as options to Definition.* instead of silently dropping implements', () => {
    const Defs = Kit.refs('Account', {
      withdraw: withdrawContract,
      withdrawImpl,
    })
    expect(() => Tooling.Definition.transition(Defs.withdrawImpl, withdrawImpl as never)).toThrow(
      /unexpected option key.*Definition\.\* takes \(ref, options\?\)/,
    )
    expect(() => Tooling.Definition.transition(Defs.withdrawImpl, null as never)).toThrow(
      /options must be a DefinitionOptions object/,
    )
  })

  it('reports Trusted (Opaque) and Unsupported obligations alongside Unimplemented', async () => {
    const opaqueContract = Transition.contract({ state: Account, input: Amount })
      .requires(({ state }) =>
        Expr.opaque({ name: 'custom-check', reads: [state.balance] }, () => true),
      )
      .ensures(({ next }) =>
        Expr.opaque({ name: 'custom-post', reads: [next.balance] }, () => true),
      )
    const opaqueEnsuresOnly = Transition.contract({ state: Account, input: Amount }).ensures(
      ({ next }) => Expr.opaque({ name: 'post-only', reads: [next.balance] }, () => true),
    )
    const opaqueExpr = Expr.in({ state: Account }, ({ state }) =>
      Expr.opaque({ name: 'opaque-leaf', reads: [state.balance] }, () => true),
    )
    const Defs = Kit.refs('Account', {
      opaqueContract,
      opaqueEnsuresOnly,
      opaqueExpr,
    })

    const entries = [
      Tooling.Definition.transitionContract(Defs.opaqueContract),
      Tooling.Definition.transitionContract(Defs.opaqueEnsuresOnly),
      Tooling.Definition.expr(Defs.opaqueExpr),
    ]

    const withoutTarget = await run(Tooling.obligations(entries))
    expect(
      withoutTarget.claims.some(
        o =>
          o.id === Defs.opaqueContract.address &&
          Tooling.ClaimStatus.$is('Unimplemented')(o.status),
      ),
    ).toBe(true)
    expect(
      withoutTarget.claims.some(
        o => o.id === Defs.opaqueContract.address && Tooling.ClaimStatus.$is('Trusted')(o.status),
      ),
    ).toBe(true)
    expect(
      withoutTarget.claims.some(
        o =>
          o.id === Defs.opaqueEnsuresOnly.address && Tooling.ClaimStatus.$is('Trusted')(o.status),
      ),
    ).toBe(true)
    expect(
      withoutTarget.claims.some(
        o => o.id === Defs.opaqueExpr.address && Tooling.ClaimStatus.$is('Trusted')(o.status),
      ),
    ).toBe(true)
    expect(withoutTarget.claims.some(o => Tooling.ClaimStatus.$is('Unsupported')(o.status))).toBe(
      false,
    )

    const withTarget = await run(
      Tooling.obligations(entries, { target: { _tag: 'sql', dialect: 'postgres' } }),
    )
    expect(
      withTarget.claims.some(
        o => o.id === Defs.opaqueExpr.address && Tooling.ClaimStatus.$is('Unsupported')(o.status),
      ),
    ).toBe(true)
  })

  it('fails index.obligations({ id }) with UnknownDeclarationError for unknown ids', async () => {
    const index = await run(Tooling.makeIndex([]))
    const exit = await Effect.runPromiseExit(index.obligations({ id: 'Missing.id' }))
    expect(exit._tag).toBe('Failure')
  })

  it('indexes TransitionContract in manifest and classifies contract changes and contract->transition replacement in semanticDiff', async () => {
    const updatedContract = Transition.contract({ state: Account, input: Amount })
      .requires(({ state, input }) => Ord.lt(input.amount, state.balance))
      .emits(Withdrawn)
      .ensures(({ state, input, next }) =>
        Eq.is(next.balance, Num.sub(state.balance, input.amount)),
      )

    const Before = Kit.refs('Account', {
      withdraw: withdrawContract,
      renameMe: withdrawContract,
    })
    const before = await run(
      Tooling.manifest([
        Tooling.Definition.transitionContract(Before.withdraw),
        Tooling.Definition.transitionContract(Before.renameMe),
      ]),
    )

    const contractDef = before.definitions.find(d => d.kind === 'transition-spec')
    expect(contractDef).toBeDefined()
    expect(contractDef?.hash).toBe(contractDef?.contract)
    expect((contractDef?.canonical.nodes.length ?? 0) > 0).toBe(true)

    const After = Kit.refs('Account', {
      withdraw: updatedContract,
      renamed: withdrawContract,
    })
    const afterRenamedAndChanged = await run(
      Tooling.manifest([
        Tooling.Definition.transitionContract(After.withdraw),
        Tooling.Definition.transitionContract(After.renamed),
      ]),
    )
    const diff1 = Tooling.semanticDiff(before, afterRenamedAndChanged)
    expect(diff1.changed).toContain(Before.withdraw.address)
    expect(diff1.renamed).toEqual([{ from: Before.renameMe.address, to: After.renamed.address }])

    const AfterImpl = Kit.refs('Account', { withdraw: withdrawImpl })
    const afterImplemented = await run(
      Tooling.manifest([Tooling.Definition.transition(AfterImpl.withdraw)]),
    )
    const beforeSingle = await run(
      Tooling.manifest([Tooling.Definition.transitionContract(Before.withdraw)]),
    )
    const diff2 = Tooling.semanticDiff(beforeSingle, afterImplemented)
    expect(diff2.changed).toEqual([Before.withdraw.address])
  })
})
