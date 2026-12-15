import { Effect, Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Artifact from '../src/artifact.js'
import * as Eq from '../src/ops/eq.js'
import * as Expr from '../src/expr.js'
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
    const entries = [
      Tooling.Definition.transitionContract('Account.withdraw', withdrawContract, { origin }),
      Tooling.Definition.transition('Account.withdrawImpl', withdrawImpl),
    ]

    const index = await run(Tooling.makeIndex(entries))
    const info = await run(index.definition('Account.withdraw'))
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
    expect(mk005[0]?.id).toBe('Account.withdraw')
    expect(mk005[0]?.severity).toBe('warning')
    expect(mk005[0]?.origin).toEqual(Option.some(origin))

    const obs = await run(Tooling.obligations(entries))
    expect(obs).toHaveLength(1)
    expect(obs[0]?.id).toBe('Account.withdraw')
    expect(obs[0]?.kind).toBe('transition-spec')
    expect(obs[0]?.origin).toEqual(Option.some(origin))
    expect(Tooling.ObligationStatus.$is('Unimplemented')(obs[0]!.status)).toBe(true)

    const implObs = await run(index.obligations({ id: 'Account.withdrawImpl' }))
    expect(implObs).toEqual([])
  })

  it('reports Opaque and Unsupported obligations alongside Unimplemented', async () => {
    const opaqueContract = Transition.contract({ state: Account, input: Amount }).requires(
      ({ state }) => Expr.opaque({ name: 'custom-check', reads: [state.balance] }, () => true),
    )
    const opaqueExpr = Expr.in({ state: Account }, ({ state }) =>
      Expr.opaque({ name: 'opaque-leaf', reads: [state.balance] }, () => true),
    )

    const entries = [
      Tooling.Definition.transitionContract('Account.opaqueContract', opaqueContract),
      Tooling.Definition.expr('Account.opaqueExpr', opaqueExpr),
    ]

    const withoutTarget = await run(Tooling.obligations(entries))
    expect(
      withoutTarget.some(
        o =>
          o.id === 'Account.opaqueContract' &&
          Tooling.ObligationStatus.$is('Unimplemented')(o.status),
      ),
    ).toBe(true)
    expect(
      withoutTarget.some(
        o => o.id === 'Account.opaqueContract' && Tooling.ObligationStatus.$is('Opaque')(o.status),
      ),
    ).toBe(true)
    expect(
      withoutTarget.some(
        o => o.id === 'Account.opaqueExpr' && Tooling.ObligationStatus.$is('Opaque')(o.status),
      ),
    ).toBe(true)
    expect(withoutTarget.some(o => Tooling.ObligationStatus.$is('Unsupported')(o.status))).toBe(
      false,
    )

    const withTarget = await run(Tooling.obligations(entries, { _tag: 'sql', dialect: 'postgres' }))
    expect(
      withTarget.some(
        o => o.id === 'Account.opaqueExpr' && Tooling.ObligationStatus.$is('Unsupported')(o.status),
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

    const before = await run(
      Tooling.manifest([
        Tooling.Definition.transitionContract('Account.withdraw', withdrawContract),
        Tooling.Definition.transitionContract('Account.renameMe', withdrawContract),
      ]),
    )

    const contractDef = before.definitions.find(d => d.kind === 'transition-spec')
    expect(contractDef).toBeDefined()
    expect(contractDef?.hash).toBe(contractDef?.contract)
    expect((contractDef?.canonical.nodes.length ?? 0) > 0).toBe(true)

    const afterRenamedAndChanged = await run(
      Tooling.manifest([
        Tooling.Definition.transitionContract('Account.withdraw', updatedContract),
        Tooling.Definition.transitionContract('Account.renamed', withdrawContract),
      ]),
    )
    const diff1 = Tooling.semanticDiff(before, afterRenamedAndChanged)
    expect(diff1.changed).toContain('Account.withdraw')
    expect(diff1.renamed).toEqual([{ from: 'Account.renameMe', to: 'Account.renamed' }])

    const afterImplemented = await run(
      Tooling.manifest([Tooling.Definition.transition('Account.withdraw', withdrawImpl)]),
    )
    const beforeSingle = await run(
      Tooling.manifest([
        Tooling.Definition.transitionContract('Account.withdraw', withdrawContract),
      ]),
    )
    const diff2 = Tooling.semanticDiff(beforeSingle, afterImplemented)
    expect(diff2.changed).toEqual(['Account.withdraw'])
  })
})
