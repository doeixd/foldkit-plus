import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Bool from '../src/ops/bool.js'
import * as Eq from '../src/ops/eq.js'
import * as Expr from '../src/expr.js'
import * as Num from '../src/ops/num.js'
import * as Ord from '../src/ops/ord.js'
import * as Prove from '../src/prove.js'
import { produced } from '../src/transitionRecorded.js'
import * as Transition from '../src/transition.js'
import * as Verdict from '../src/verdict.js'

const Account = Schema.Struct({
  balance: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
})
const PositiveAmount = Schema.Struct({
  amount: Schema.Int.check(Schema.isGreaterThan(0)),
})
const NonNegAmount = Schema.Struct({
  amount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
})
const LargeAmount = Schema.Struct({
  amount: Schema.Int.check(Schema.isGreaterThan(10)),
})
const Withdrawn = Schema.TaggedStruct('Withdrawn', {
  amount: Schema.Int.check(Schema.isGreaterThan(0)),
})
const Audit = Schema.TaggedStruct('Audit', {
  code: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
})

const run = <A, E>(eff: Effect.Effect<A, E>): Promise<A> => Effect.runPromise(eff)

describe('Prove.implements (W12 item 64 phase 4)', () => {
  it('proves a sound implementation with requires, ensures, and emits', async () => {
    const withdrawContract = Transition.contract({ state: Account, input: PositiveAmount })
      .requires(({ state, input }) => Ord.lte(input.amount, state.balance))
      .emits(Withdrawn)
      .ensures(({ state, input, next }) =>
        Eq.is(next.balance, Num.sub(state.balance, input.amount)),
      )

    const withdraw = withdrawContract.implement({
      apply: ({ state, input }) => [Transition.add(state.balance, Num.neg(input.amount))],
      emits: ({ input }) => [Transition.emit('Withdrawn', { amount: input.amount })],
    })

    const verdict = await run(Prove.implements(withdrawContract, withdraw))
    expect(Verdict.isTrue(verdict)).toBe(true)
    if (Verdict.isTrue(verdict)) {
      expect(Option.isSome(verdict.evidence)).toBe(true)
    }
  })

  it('proves a weakened guard when state invariant holds under when and ensures holds under requires', async () => {
    const withdrawContract = Transition.contract({ state: Account, input: NonNegAmount })
      .requires(({ state, input }) =>
        Bool.and(Ord.gt(input.amount, 0), Ord.lte(input.amount, state.balance)),
      )
      .ensures(({ state, input, next }) =>
        Eq.is(next.balance, Num.sub(state.balance, input.amount)),
      )

    const withdraw = Transition.make({
      state: Account,
      input: NonNegAmount,
      when: ({ state, input }) => Ord.lte(input.amount, state.balance),
      apply: ({ state, input }) => [Transition.add(state.balance, Num.neg(input.amount))],
    })

    const verdict = await run(Prove.implements(withdrawContract, withdraw))
    expect(Verdict.isTrue(verdict)).toBe(true)
  })

  it('proves contravariantly widened inputSchema when ensures holds on I_c (not I_t \\ I_c)', async () => {
    const contract = Transition.contract({ state: Account, input: PositiveAmount })
      .requires(({ state, input }) => Ord.lte(input.amount, state.balance))
      .ensures(({ state, next }) => Ord.lt(next.balance, state.balance))

    const tr = Transition.make({
      state: Account,
      input: NonNegAmount,
      when: ({ state, input }) => Ord.lte(input.amount, state.balance),
      apply: ({ state, input }) => [Transition.add(state.balance, Num.neg(input.amount))],
    })

    const verdict = await run(
      Prove.implements(
        contract,
        tr as unknown as Transition.Transition<
          { readonly balance: number },
          { readonly amount: number },
          never
        >,
      ),
    )
    expect(Verdict.isTrue(verdict)).toBe(true)
  })

  it('strips unrelated extra transition.ensures so it does not falsely fail contract refinement', async () => {
    const contract = Transition.contract({ state: Account, input: PositiveAmount })
      .requires(({ state, input }) => Ord.lte(input.amount, state.balance))
      .ensures(({ state, input, next }) =>
        Eq.is(next.balance, Num.sub(state.balance, input.amount)),
      )

    const tr = Transition.make({
      state: Account,
      input: PositiveAmount,
      when: ({ state, input }) => Ord.lte(input.amount, state.balance),
      apply: ({ state, input }) => [Transition.add(state.balance, Num.neg(input.amount))],
      ensures: ({ next }) =>
        Expr.opaque({ name: 'extra-unprovable', reads: [next.balance] }, () => true),
    })

    const verdict = await run(Prove.implements(contract, tr))
    expect(Verdict.isTrue(verdict)).toBe(true)
  })

  it('refutes a narrower guard with a replaying witness where Transition.step refuses with Guard', async () => {
    const contract = Transition.contract({ state: Account, input: PositiveAmount }).requires(
      ({ state, input }) => Ord.lte(input.amount, state.balance),
    )

    const narrower = Transition.make({
      state: Account,
      input: PositiveAmount,
      when: ({ state, input }) =>
        Bool.and(Ord.lte(input.amount, state.balance), Ord.lte(input.amount, 50)),
      apply: ({ state, input }) => [Transition.add(state.balance, Num.neg(input.amount))],
    })

    const verdict = await run(Prove.implements(contract, narrower))
    expect(Verdict.isFalse(verdict)).toBe(true)
    if (Verdict.isFalse(verdict)) {
      expect(Option.isSome(verdict.witness)).toBe(true)
      const w = Option.getOrThrow(verdict.witness)
      const balance = w['state.balance'] as number
      const amount = w['input.amount'] as number
      expect(amount <= balance).toBe(true)
      const stepped = Transition.step(narrower, { balance }, { amount })
      expect(Result.isFailure(stepped)).toBe(true)
      if (Result.isFailure(stepped)) {
        expect(stepped.failure.why._tag).toBe('Guard')
      }
    }
  })

  it('refutes a guard that overflows with GuardRefused where contract.requires holds', async () => {
    const contract = Transition.contract({ state: Account, input: PositiveAmount }).requires(
      ({ state }) => Ord.gte(state.balance, 0),
    )

    const overflowing = Transition.make({
      state: Account,
      input: PositiveAmount,
      when: ({ state, input }) => Ord.gt(Num.add(state.balance, input.amount), 0),
      apply: ({ state }) => [Transition.set(state.balance, state.balance)],
    })

    const verdict = await run(Prove.implements(contract, overflowing))
    expect(Verdict.isFalse(verdict)).toBe(true)
    if (Verdict.isFalse(verdict)) {
      const w = Option.getOrThrow(verdict.witness)
      const stepped = Transition.step(
        overflowing,
        { balance: w['state.balance'] as number },
        { amount: w['input.amount'] as number },
      )
      expect(Result.isFailure(stepped)).toBe(true)
      if (Result.isFailure(stepped)) {
        expect(stepped.failure.why._tag).toBe('GuardRefused')
      }
    }
  })

  it('refutes violated contract.ensures with a replaying witness', async () => {
    const contract = Transition.contract({ state: Account, input: PositiveAmount })
      .requires(({ state, input }) => Ord.lte(input.amount, state.balance))
      .ensures(({ state, input, next }) =>
        Eq.is(next.balance, Num.sub(state.balance, input.amount)),
      )

    const buggy = Transition.make({
      state: Account,
      input: PositiveAmount,
      when: ({ state, input }) => Ord.lte(input.amount, state.balance),
      apply: ({ state }) => [Transition.set(state.balance, state.balance)],
    })

    const verdict = await run(Prove.implements(contract, buggy))
    expect(Verdict.isFalse(verdict)).toBe(true)
    if (Verdict.isFalse(verdict)) {
      expect(Option.isSome(verdict.witness)).toBe(true)
    }
  })

  it('refutes violated stateSchema on a weakened-guard region', async () => {
    const contract = Transition.contract({ state: Account, input: PositiveAmount })
      .requires(({ state, input }) => Ord.lte(input.amount, state.balance))
      .ensures(({ state, input, next }) =>
        Eq.is(next.balance, Num.sub(state.balance, input.amount)),
      )

    const unguarded = Transition.make({
      state: Account,
      input: PositiveAmount,
      apply: ({ state, input }) => [Transition.add(state.balance, Num.neg(input.amount))],
    })

    const verdict = await run(Prove.implements(contract, unguarded))
    expect(Verdict.isFalse(verdict)).toBe(true)
    if (Verdict.isFalse(verdict)) {
      expect(Option.isSome(verdict.witness)).toBe(true)
    }
  })

  it('refutes reachable undeclared emit tag and proves unreachable undeclared emit tag', async () => {
    const contract = Transition.contract({ state: Account, input: PositiveAmount })
      .requires(({ state, input }) => Ord.lte(input.amount, state.balance))
      .emits(Withdrawn)

    const badEmit = Transition.make({
      state: Account,
      input: PositiveAmount,
      when: ({ state, input }) => Ord.lte(input.amount, state.balance),
      apply: ({ state, input }) => [Transition.add(state.balance, Num.neg(input.amount))],
      emits: ({ input }) => [Transition.emit('Audit', { code: input.amount })],
    })

    const badVerdict = await run(
      Prove.implements(
        contract,
        badEmit as unknown as Transition.Transition<
          { readonly balance: number },
          { readonly amount: number },
          { readonly _tag: 'Withdrawn'; readonly amount: number }
        >,
      ),
    )
    expect(Verdict.isFalse(badVerdict)).toBe(true)

    const unreachableEmit = Transition.make({
      state: Account,
      input: PositiveAmount,
      when: ({ state, input }) => Ord.lte(input.amount, state.balance),
      apply: ({ state, input }) => [Transition.add(state.balance, Num.neg(input.amount))],
      emits: ({ input }) => [
        Transition.emit('Audit', { code: input.amount }, { when: Ord.lt(input.amount, 0) }),
      ],
    })

    const okVerdict = await run(
      Prove.implements(
        contract,
        unreachableEmit as unknown as Transition.Transition<
          { readonly balance: number },
          { readonly amount: number },
          { readonly _tag: 'Withdrawn'; readonly amount: number }
        >,
      ),
    )
    expect(Verdict.isTrue(okVerdict)).toBe(true)
  })

  it('refutes structurally mismatched emits (missing required field or excess field) as False, not Unknown', async () => {
    const contract = Transition.contract({ state: Account, input: PositiveAmount })
      .requires(({ state, input }) => Ord.lte(input.amount, state.balance))
      .emits(Withdrawn)

    const missingField = Transition.make({
      state: Account,
      input: PositiveAmount,
      when: ({ state, input }) => Ord.lte(input.amount, state.balance),
      apply: ({ state, input }) => [Transition.add(state.balance, Num.neg(input.amount))],
      emits: () => [Transition.emit('Withdrawn', {})],
    })

    const missingVerdict = await run(
      Prove.implements(
        contract,
        missingField as unknown as Transition.Transition<
          { readonly balance: number },
          { readonly amount: number },
          { readonly _tag: 'Withdrawn'; readonly amount: number }
        >,
      ),
    )
    expect(Verdict.isFalse(missingVerdict)).toBe(true)

    const excessField = Transition.make({
      state: Account,
      input: PositiveAmount,
      when: ({ state, input }) => Ord.lte(input.amount, state.balance),
      apply: ({ state, input }) => [Transition.add(state.balance, Num.neg(input.amount))],
      emits: ({ input }) => [Transition.emit('Withdrawn', { amount: input.amount, extra: 1 })],
    })

    const excessVerdict = await run(
      Prove.implements(
        contract,
        excessField as unknown as Transition.Transition<
          { readonly balance: number },
          { readonly amount: number },
          { readonly _tag: 'Withdrawn'; readonly amount: number }
        >,
      ),
    )
    expect(Verdict.isFalse(excessVerdict)).toBe(true)
  })

  it('refutes emit payload violating declared emitSchema refinement across multiple same-tag emits', async () => {
    const contract = Transition.contract({ state: Account, input: PositiveAmount })
      .requires(({ state, input }) => Ord.lte(input.amount, state.balance))
      .emits(Withdrawn, Audit)

    const multiEmit = Transition.make({
      state: Account,
      input: PositiveAmount,
      when: ({ state, input }) => Ord.lte(input.amount, state.balance),
      apply: ({ state, input }) => [Transition.add(state.balance, Num.neg(input.amount))],
      emits: ({ input }) => [
        Transition.emit('Withdrawn', { amount: input.amount }),
        Transition.emit('Withdrawn', { amount: Num.neg(input.amount) }),
      ],
    })

    const verdict = await run(
      Prove.implements(
        contract,
        multiEmit as unknown as Transition.Transition<
          { readonly balance: number },
          { readonly amount: number },
          | { readonly _tag: 'Withdrawn'; readonly amount: number }
          | { readonly _tag: 'Audit'; readonly code: number }
        >,
      ),
    )
    expect(Verdict.isFalse(verdict)).toBe(true)
    if (Verdict.isFalse(verdict)) {
      expect(Option.isSome(verdict.witness)).toBe(true)
    }
  })

  it('refutes narrower inputSchema and non-equal stateSchema with prefixed witnesses', async () => {
    const contract = Transition.contract({ state: Account, input: PositiveAmount }).requires(
      ({ state, input }) => Ord.lte(input.amount, state.balance),
    )

    const narrowerInput = Transition.make({
      state: Account,
      input: LargeAmount,
      when: ({ state, input }) => Ord.lte(input.amount, state.balance),
      apply: ({ state, input }) => [Transition.add(state.balance, Num.neg(input.amount))],
    })

    const inputVerdict = await run(Prove.implements(contract, narrowerInput))
    expect(Verdict.isFalse(inputVerdict)).toBe(true)
    if (Verdict.isFalse(inputVerdict)) {
      const w = Option.getOrThrow(inputVerdict.witness)
      expect(Object.keys(w).some(k => k.startsWith('input.'))).toBe(true)
    }

    const DifferentAccount = Schema.Struct({
      balance: Schema.Int.check(Schema.isGreaterThanOrEqualTo(10)),
    })
    const differentState = Transition.make({
      state: DifferentAccount,
      input: PositiveAmount,
      when: ({ state, input }) => Ord.lte(input.amount, state.balance),
      apply: ({ state, input }) => [Transition.add(state.balance, Num.neg(input.amount))],
    })

    const stateVerdict = await run(Prove.implements(contract, differentState))
    expect(Verdict.isFalse(stateVerdict)).toBe(true)
    if (Verdict.isFalse(stateVerdict)) {
      const w = Option.getOrThrow(stateVerdict.witness)
      expect(Object.keys(w).some(k => k.startsWith('state.'))).toBe(true)
    }

    const WeakerAccount = Schema.Struct({
      balance: Schema.Int.check(Schema.isGreaterThanOrEqualTo(-10)),
    })
    const weakerState = Transition.make({
      state: WeakerAccount,
      input: PositiveAmount,
      when: ({ state, input }) => Ord.lte(input.amount, state.balance),
      apply: ({ state, input }) => [Transition.add(state.balance, Num.neg(input.amount))],
    })
    const weakerStateVerdict = await run(Prove.implements(contract, weakerState))
    expect(Verdict.isFalse(weakerStateVerdict)).toBe(true)
    if (Verdict.isFalse(weakerStateVerdict)) {
      const w = Option.getOrThrow(weakerStateVerdict.witness)
      expect(Object.keys(w).some(k => k.startsWith('state.'))).toBe(true)
    }
  })

  it('returns Unknown for missing runtime Schemas, carried owners, opaque nodes, and exhausted budget', async () => {
    const contract = Transition.contract({ state: Account, input: PositiveAmount }).requires(
      ({ state, input }) => Ord.lte(input.amount, state.balance),
    )
    const tr = contract.implement({
      apply: ({ state, input }) => [Transition.add(state.balance, Num.neg(input.amount))],
    })

    const noSchema = produced({ ...tr, stateSchema: Option.none() })
    const missingVerdict = await run(Prove.implements(contract, noSchema))
    expect(Verdict.isUnknown(missingVerdict)).toBe(true)
    if (Verdict.isUnknown(missingVerdict)) {
      expect(Option.map(missingVerdict.obligation, o => o.kind)).toEqual(Option.some('missing-env'))
    }

    const withCarried = produced({
      ...tr,
      carried: [{ at: ['balance'], schema: Schema.Int }],
    })
    const carriedVerdict = await run(Prove.implements(contract, withCarried))
    expect(Verdict.isUnknown(carriedVerdict)).toBe(true)
    if (Verdict.isUnknown(carriedVerdict)) {
      expect(Option.map(carriedVerdict.obligation, o => o.kind)).toEqual(Option.some('unsupported'))
    }

    // The contract asks what no reader sees into: the solver's counterexample is replayed under it.
    const asking = (admits: (balance: number, amount: number) => boolean) =>
      Transition.contract({ state: Account, input: PositiveAmount }).requires(({ state, input }) =>
        Expr.opaque({ name: 'custom-pred', reads: [state.balance, input.amount] }, env =>
          admits(env.state.balance, env.input.amount),
        ),
      )
    const admitsMore = await run(
      Prove.implements(
        asking(() => true),
        tr,
      ),
    )
    expect(admitsMore._tag).toBe('False')
    const opaqueContract = asking((balance, amount) => amount <= balance)
    const opaqueVerdict = await run(Prove.implements(opaqueContract, tr))
    expect(Verdict.isUnknown(opaqueVerdict)).toBe(true)
    if (Verdict.isUnknown(opaqueVerdict)) {
      expect(Option.map(opaqueVerdict.obligation, o => o.kind)).toEqual(Option.some('opaque'))
    }

    const budgetVerdict = await run(Prove.implements(contract, tr, { timeoutMs: 0 }))
    expect(Verdict.isUnknown(budgetVerdict)).toBe(true)
    if (Verdict.isUnknown(budgetVerdict)) {
      expect(Option.map(budgetVerdict.obligation, o => o.kind)).toEqual(Option.some('budget'))
    }
  })
})
