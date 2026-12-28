import { Effect, Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Artifact from '../src/artifact.js'
import * as Eq from '../src/ops/eq.js'
import * as Expr from '../src/expr.js'
import * as Kit from '../src/kit.js'
import * as Machine from '../src/machine.js'
import * as Arr from '../src/ops/arr.js'
import * as Num from '../src/ops/num.js'
import * as Path from '../src/path.js'
import * as Prove from '../src/prove.js'
import * as Tooling from '../src/tooling.js'
import * as Transition from '../src/transition.js'
import * as Verdict from '../src/verdict.js'

const Balance = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1000 }))
const Amount = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 }))
const Child = Schema.Struct({ id: Schema.String, balance: Balance })
const Outer = Schema.Struct({ child: Child, other: Schema.Int })
const OuterList = Schema.Struct({ items: Arr.keyed(Child, each => each.id) })

const Deposit = Transition.make({
  state: Child,
  input: Schema.Struct({ amount: Amount }),
  when: ({ state, input }) => Num.lte(Num.add(state.balance, input.amount), 1000),
  apply: ({ state, input }) => [
    Transition.set(state.balance, Num.add(state.balance, input.amount)),
  ],
  ensures: ({ state, input, next }) => Eq.is(next.balance, Num.add(state.balance, input.amount)),
})

const DepositWithFalseEnsures = Transition.make({
  state: Child,
  input: Schema.Struct({ amount: Amount }),
  when: ({ state, input }) => Num.lte(Num.add(state.balance, input.amount), 1000),
  apply: ({ state, input }) => [
    Transition.set(state.balance, Num.add(state.balance, input.amount)),
  ],
  ensures: ({ state, next }) => Num.lt(next.balance, state.balance),
})

const depositWithoutEnsures = () =>
  Transition.make({
    state: Child,
    input: Schema.Struct({ amount: Amount }),
    when: ({ state, input }) => Num.lte(Num.add(state.balance, input.amount), 1000),
    apply: ({ state, input }) => [
      Transition.set(state.balance, Num.add(state.balance, input.amount)),
    ],
  })

describe('K15: Transition.lift carries ensures and Transition.ensures is always an Option', () => {
  it('sets ensures to Option.none() on every constructor when omitted', () => {
    const DepositNoEnsures = depositWithoutEnsures()
    expect(DepositNoEnsures.ensures).toEqual(Option.none())

    const liftedNoEnsures = Transition.lift(Path.from(Outer).child, DepositNoEnsures)
    expect(liftedNoEnsures.ensures).toEqual(Option.none())

    const opaqueTr = Transition.opaque({
      name: 'bump',
      state: Child,
      input: Schema.Struct({}),
      reads: ({ state }) => [state.balance],
      writes: ({ state }) => [state.balance],
      run: state => ({ ...state, balance: state.balance }),
    })
    expect(opaqueTr.ensures).toEqual(Option.none())

    const childMachine = Machine.make({ state: Child, transitions: { DepositNoEnsures } })
    const eachLifted = Machine.each(Path.from(OuterList).items, childMachine)
    expect(eachLifted.transitions.DepositNoEnsures.ensures).toEqual(Option.none())
  })

  it('carries and rewrites ensures (both state and next) across Transition.lift', () => {
    const lifted = Transition.lift(Path.from(Outer).child, Deposit)
    expect(Option.isSome(lifted.ensures)).toBe(true)
    if (Option.isNone(lifted.ensures)) return

    const ensures = lifted.ensures.value
    const before = { child: { id: 'c1', balance: 10 }, other: 0 }
    const input = { amount: 5 }
    const goodAfter = { child: { id: 'c1', balance: 15 }, other: 0 }
    const badAfter = { child: { id: 'c1', balance: 12 }, other: 0 }

    expect(Expr.eval(ensures, { state: before, input, supplied: {}, next: goodAfter })).toBe(true)
    expect(Expr.eval(ensures, { state: before, input, supplied: {}, next: badAfter })).toBe(false)
  })

  it('Prove.transition proves valid lifted ensures and refutes violated lifted ensures', async () => {
    const liftedValid = Transition.lift(Path.from(Outer).child, Deposit)
    const validProof = await Effect.runPromise(Prove.transition(Outer, liftedValid))
    expect(Verdict.isTrue(validProof)).toBe(true)

    const liftedBad = Transition.lift(Path.from(Outer).child, DepositWithFalseEnsures)
    const badProof = await Effect.runPromise(Prove.transition(Outer, liftedBad))
    expect(Verdict.isFalse(badProof)).toBe(true)
  })

  it('a lifted ensures enters the contract hash and SemanticIndex reads, not the executable hash', async () => {
    const liftedA = Transition.lift(Path.from(Outer).child, Deposit)
    const liftedB = Transition.lift(Path.from(Outer).child, depositWithoutEnsures())

    const OuterRefs = Kit.refs('Outer', {
      depositWithEnsures: liftedA,
      depositNoEnsures: liftedB,
    })
    const index = await Effect.runPromise(
      Tooling.makeIndex([
        Tooling.Definition.transition(OuterRefs.depositWithEnsures),
        Tooling.Definition.transition(OuterRefs.depositNoEnsures),
      ]),
    )
    const infoA = await Effect.runPromise(index.definition(OuterRefs.depositWithEnsures))
    const infoB = await Effect.runPromise(index.definition(OuterRefs.depositNoEnsures))

    expect(Option.isSome(infoA.fingerprint)).toBe(true)
    expect(infoA.fingerprint).toEqual(infoB.fingerprint)
    expect(infoA.reads).toContain('next.child.balance')
    const [a, b] = await Effect.runPromise(
      Effect.all([Artifact.transitionHashes(liftedA), Artifact.transitionHashes(liftedB)]),
    )
    expect(a.executable).toBe(b.executable)
    expect(a.contract).not.toBe(b.contract)
  })
})
