/**
 * A `True` from `Abstract.checkTransition` or `Prove.transition` says every
 * step leaves a state the state Schema accepts. Each case below writes a
 * value the Schema refuses for some state, so neither may answer `True`; each
 * names the check or the source it could not show. A decided `False` stays
 * decided when the solver is missing.
 */
import { Effect, Layer, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Num, Transition, Verdict } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Prove from '@doeixd/metakit/prove'

const Even = Schema.makeFilter((n: number) => n % 2 === 0, { expected: 'an even number' })

const unknownNaming = (verdict: Verdict.Verdict<unknown>, name: string) => {
  expect(verdict._tag).toBe('Unknown')
  if (Verdict.isUnknown(verdict)) expect(verdict.reason).toContain(name)
}

const EvenState = Schema.Struct({ n: Schema.Int.check(Even) })
const BumpEven = Transition.make({
  state: EvenState,
  input: Schema.Struct({}),
  apply: ({ state }) => [Transition.set(state.n, Num.add(state.n, 1))],
})

const MultipleState = Schema.Struct({ n: Schema.Int.check(Schema.isMultipleOf(2)) })
const BumpMultiple = Transition.make({
  state: MultipleState,
  input: Schema.Struct({}),
  apply: ({ state }) => [Transition.set(state.n, Num.add(state.n, 1))],
})

const NotZero = Schema.makeFilter((u: string | number) => u !== 0, { expected: 'not zero' })
const UnionCheckState = Schema.Struct({
  u: Schema.Union([Schema.Int, Schema.String]).check(NotZero),
  v: Schema.Int,
})
const CopyIntoCheckedUnion = Transition.make({
  state: UnionCheckState,
  input: Schema.Struct({}),
  apply: ({ state }) => [Transition.set(state.u, state.v)],
})

const Ordered = Schema.makeFilter((r: { lo: number; hi: number }) => r.lo <= r.hi, {
  expected: 'lo at most hi',
})
const RangeState = Schema.Struct({
  range: Schema.Struct({ lo: Schema.Int, hi: Schema.Int }).check(Ordered),
})
const RaiseLo = Transition.make({
  state: RangeState,
  input: Schema.Struct({}),
  apply: ({ state }) => [Transition.set(state.range.lo, Num.add(state.range.lo, 1))],
})

const CopyRangeState = Schema.Struct({
  range: Schema.Struct({ lo: Schema.Int, hi: Schema.Int }).check(Ordered),
  other: Schema.Struct({ lo: Schema.Int, hi: Schema.Int }),
})
const CopyRange = Transition.make({
  state: CopyRangeState,
  input: Schema.Struct({}),
  apply: ({ state }) => [Transition.set(state.range, state.other)],
})

const NotThree = Schema.makeFilter((s: { n: number }) => s.n !== 3, { expected: 'n is not 3' })
const WholeState = Schema.Struct({ n: Schema.Int }).check(NotThree)
const BumpWhole = Transition.make({
  state: WholeState,
  input: Schema.Struct({}),
  apply: ({ state }) => [Transition.set(state.n, Num.add(state.n, 1))],
})

// A union whose first member is the target's own Schema, and a second member the target refuses.
const Long = Schema.String.check(Schema.isMinLength(3))
const TextUnionState = Schema.Struct({ a: Schema.Union([Long, Schema.String]), b: Long })
const CopyTextUnion = Transition.make({
  state: TextUnionState,
  input: Schema.Struct({}),
  apply: ({ state }) => [Transition.set(state.b, state.a)],
})
const OtherUnionState = Schema.Struct({
  a: Schema.Union([Long, Schema.String, Schema.Number]),
  b: Schema.Union([Long, Schema.Number]),
})
const CopyOtherUnion = Transition.make({
  state: OtherUnionState,
  input: Schema.Struct({}),
  apply: ({ state }) => [Transition.set(state.b, state.a)],
})

const FiniteState = Schema.Struct({ x: Schema.Number, y: Schema.Finite, z: Schema.Finite })
const CopyUnbounded = Transition.make({
  state: FiniteState,
  input: Schema.Struct({}),
  when: ({ state }) => Num.gt(state.x, 0),
  apply: ({ state }) => [Transition.set(state.y, state.x)],
})
const CopyFinite = Transition.make({
  state: FiniteState,
  input: Schema.Struct({}),
  apply: ({ state }) => [Transition.set(state.y, state.z)],
})
// Arithmetic refuses an operand past the safe range, infinities included, so its result is finite.
const SumUnbounded = Transition.make({
  state: FiniteState,
  input: Schema.Struct({}),
  when: ({ state }) => Num.gt(state.x, 0),
  apply: ({ state }) => [Transition.set(state.y, Num.add(state.x, 1))],
})

interface Case {
  readonly check: () => Verdict.Verdict<never>
  readonly prove: () => Effect.Effect<Verdict.Verdict<unknown>, Prove.SolverUnavailableError>
}
const both = <S extends Schema.Top, I, E, Sup>(
  state: S,
  transition: Transition.Transition<S['Type'], I, E, Sup>,
): Case => ({
  check: () => Abstract.checkTransition(state, transition),
  prove: () => Prove.transition(state, transition),
})

const unsound: ReadonlyArray<readonly [string, Case, string]> = [
  ['an unread filter on the written field', both(EvenState, BumpEven), 'an even number'],
  [
    'an unread isMultipleOf on the written field',
    both(MultipleState, BumpMultiple),
    'isMultipleOf',
  ],
  ['an unread check on a union field', both(UnionCheckState, CopyIntoCheckedUnion), 'not zero'],
  [
    'an unread check on the struct a write reaches into',
    both(RangeState, RaiseLo),
    'lo at most hi',
  ],
  ['an unread check on a struct written whole', both(CopyRangeState, CopyRange), 'lo at most hi'],
  ['an unread check on the whole state', both(WholeState, BumpWhole), 'n is not 3'],
  ['a text union whose first member is the target', both(TextUnionState, CopyTextUnion), 'state.a'],
  ['a union whose first member is the target', both(OtherUnionState, CopyOtherUnion), 'state.a'],
  ['a number that may be infinite into Finite', both(FiniteState, CopyUnbounded), 'state.x'],
]

describe('Abstract.checkTransition', () => {
  it.each(unsound)('is Unknown for %s', (_, { check }, name) => {
    unknownNaming(check(), name)
  })

  it('proves a finite field copied into Finite, and an arithmetic result written there', () => {
    expect(Verdict.isTrue(Abstract.checkTransition(FiniteState, CopyFinite))).toBe(true)
    expect(Verdict.isTrue(Abstract.checkTransition(FiniteState, SumUnbounded))).toBe(true)
  })
})

describe('Prove.transition', () => {
  it.each(unsound)(
    'is not True for %s',
    async (_, { prove }) => {
      const verdict = await Effect.runPromise(prove())
      expect(verdict._tag).not.toBe('True')
    },
    30_000,
  )
})

const Capped = Schema.Struct({ n: Schema.Int.check(Schema.isLessThan(10)) })
const Overflow = Transition.make({
  state: Capped,
  input: Schema.Struct({}),
  apply: ({ state }) => [Transition.set(state.n, 20)],
})

const missing = Layer.succeed(Prove.Solver, {
  name: 'missing',
  encoding: 'none',
  solve: () => Effect.fail(new Prove.SolverUnavailableError({ cause: 'not installed' })),
})

describe('without a solver', () => {
  it('Prove.transition keeps the False the synchronous check decided', async () => {
    expect(Verdict.isFalse(Abstract.checkTransition(Capped, Overflow))).toBe(true)
    const verdict = await Effect.runPromise(
      Prove.transition(Capped, Overflow).pipe(Effect.provide(missing)),
    )
    expect(verdict._tag).toBe('False')
  })

  it('Prove.invariant keeps the False the synchronous check decided', async () => {
    const goal = Num.lt(Expr.lit(20), 10)
    expect(Verdict.isFalse(Abstract.checkInvariant(Capped, goal))).toBe(true)
    const verdict = await Effect.runPromise(
      Prove.invariant(Capped, goal).pipe(Effect.provide(missing)),
    )
    expect(verdict._tag).toBe('False')
  })

  it('Prove.transition keeps the Unknown of a check no reader can read', async () => {
    const verdict = await Effect.runPromise(
      Prove.transition(EvenState, BumpEven).pipe(Effect.provide(missing)),
    )
    unknownNaming(verdict, 'an even number')
  })
})
