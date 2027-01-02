/**
 * A `True` from `Abstract.checkTransition` or `Prove.transition` says every
 * step leaves a state the state Schema accepts, and one from `Prove.fn` that
 * every result is one the result Schema accepts. Each case below writes a
 * value the Schema refuses for some input, so none may answer `True`; each
 * names the check or the source it could not show. A goal refused for NaN is
 * not proved of a field that admits it. A decided `False` stays decided when
 * the solver is missing.
 */
import { Effect, Layer, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Bool, Eq, Expr, Num, Ord, Path, Transition, Verdict } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Fn from '@doeixd/metakit/fn'
import * as Machine from '@doeixd/metakit/machine'
import * as Prove from '@doeixd/metakit/prove'
import { refusedInvalid } from './support/refusedInvalid.js'
import { under } from './support/witness.js'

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

// A constant the field refuses in one branch of a conditional: the solver reads neither the filter nor
// that 1.5 is no integer, so it proves the branch the checker refutes.
const NotFive = Schema.makeFilter((n: number) => n !== 5, { expected: 'not five' })
const Percent = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }))
const BranchState = Schema.Struct({
  k: Percent,
  x: Schema.Number.check(NotFive),
  i: Schema.Int,
  t: Schema.String,
})
const WriteFiveAbove = Transition.make({
  state: BranchState,
  input: Schema.Struct({}),
  apply: ({ state }) => [
    Transition.set(state.x, Expr.when(Ord.gt(state.k, 50), { then: 5, else: 7 })),
  ],
})
const WriteFractionAbove = Transition.make({
  state: BranchState,
  input: Schema.Struct({}),
  apply: ({ state }) => [
    Transition.set(state.i, Expr.when(Ord.gt(state.k, 50), { then: 1.5, else: 7 })),
  ],
})
const WriteFiveOnArm = Transition.make({
  state: BranchState,
  input: Schema.Struct({}),
  apply: ({ state }) => [Transition.set(state.x, Expr.matchOrElse(state.t, { go: 5, stay: 7 }, 8))],
})

const fiveUnderOpaque = (pass: boolean) =>
  Transition.make({
    state: BranchState,
    input: Schema.Struct({}),
    when: () => Expr.opaque({ name: pass ? 'pass' : 'block' }, () => pass),
    apply: ({ state }) => [Transition.set(state.x, 5)],
  })
const FiveUnderOpaque = fiveUnderOpaque(true)

interface Case {
  readonly check: () => Verdict.Verdict<Readonly<Record<string, unknown>>>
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
  [
    'a branch writing a constant an unread filter refuses',
    both(BranchState, WriteFiveAbove),
    'state.k',
  ],
  ['a branch writing a fraction into Int', both(BranchState, WriteFractionAbove), 'state.k'],
  [
    'a Match arm writing a constant an unread filter refuses',
    both(BranchState, WriteFiveOnArm),
    'state.t',
  ],
]

describe('Abstract.checkTransition', () => {
  it('refutes a refused constant only when replay passes the opaque guard', () => {
    const verdict = Abstract.checkTransition(BranchState, FiveUnderOpaque)
    if (!Verdict.isFalse(verdict)) throw new Error(`expected False, got ${verdict._tag}`)
    const before = admitted(BranchState, under(Option.getOrThrow(verdict.witness), 'state'))
    expect(refusedInvalid(Transition.step(FiveUnderOpaque, before, {}))).toBe(true)

    const blocked = fiveUnderOpaque(false)
    const step = Transition.step(blocked, before, {})
    expect(Result.isFailure(step) && step.failure.why._tag).toBe('Guard')
    const unresolved = Abstract.checkTransition(BranchState, blocked)
    if (!Verdict.isUnknown(unresolved)) throw new Error(`expected Unknown, got ${unresolved._tag}`)
    expect(Option.getOrThrow(unresolved.obligation)).toEqual({ kind: 'opaque', detail: 'block' })
  })

  it.each(unsound)('is Unknown for %s', (_, { check }, name) => {
    unknownNaming(check(), name)
  })

  it('proves a finite field copied into Finite, and an arithmetic result written there', () => {
    expect(Verdict.isTrue(Abstract.checkTransition(FiniteState, CopyFinite))).toBe(true)
    expect(Verdict.isTrue(Abstract.checkTransition(FiniteState, SumUnbounded))).toBe(true)
  })
})

describe('Prove.transition', () => {
  it('cannot prove a refused constant under an opaque guard that passes', async () => {
    const verdict = await Effect.runPromise(Prove.transition(BranchState, FiveUnderOpaque))
    expect(verdict._tag).not.toBe('True')
  }, 30_000)

  it.each(unsound)(
    'is not True for %s',
    async (_, { prove }) => {
      const verdict = await Effect.runPromise(prove())
      expect(verdict._tag).not.toBe('True')
    },
    30_000,
  )
})

// The same facts of a result Schema, which `Prove.fn` checks as `Prove.transition` checks a written field.
const Positive = Schema.Number.check(Schema.isGreaterThan(0))
// Small enough that `n + 1` is never refused: the only fact left to show is the result's check.
const Small = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }))
const IntoEven = Fn.make({ n: Small }, ({ n }) => Num.add(n, 1)).returns(Schema.Int.check(Even))
const Pair = Schema.Struct({ lo: Schema.Int, hi: Schema.Int })

const unsoundFn: ReadonlyArray<readonly [string, Case['prove'], string]> = [
  ['an unread filter on the result', () => Prove.fn(IntoEven), 'an even number'],
  [
    'an unread isMultipleOf on the result',
    () =>
      Prove.fn(
        Fn.make({ n: Small }, ({ n }) => Num.add(n, 1)).returns(
          Schema.Int.check(Schema.isMultipleOf(2)),
        ),
      ),
    'isMultipleOf',
  ],
  [
    'an unread check on a union result',
    () =>
      Prove.fn(
        Fn.make({ v: Schema.Int }, ({ v }) => v).returns(
          Schema.Union([Schema.Int, Schema.String]).check(NotZero),
        ),
      ),
    'not zero',
  ],
  [
    'an unread check on a struct result copied from a parameter',
    () => Prove.fn(Fn.make({ other: Pair }, ({ other }) => other).returns(Pair.check(Ordered))),
    'lo at most hi',
  ],
  [
    'a text union whose first member is the result',
    () => Prove.fn(Fn.make({ a: Schema.Union([Long, Schema.String]) }, ({ a }) => a).returns(Long)),
    'params.a',
  ],
  [
    'a union whose first member is the result',
    () =>
      Prove.fn(
        Fn.make({ a: Schema.Union([Long, Schema.String, Schema.Number]) }, ({ a }) => a).returns(
          Schema.Union([Long, Schema.Number]),
        ),
      ),
    'params.a',
  ],
  [
    'a number that may be infinite into Finite',
    () => Prove.fn(Fn.make({ x: Positive }, ({ x }) => x).returns(Schema.Finite)),
    'params.x',
  ],
  [
    'a number that may be a fraction into Int',
    () => Prove.fn(Fn.make({ x: Positive }, ({ x }) => x).returns(Schema.Int)),
    'params.x',
  ],
  [
    'an unread filter on an intermediate result',
    () => Prove.fn(IntoEven.map(() => 99)),
    'an even number',
  ],
]

describe('Prove.fn', () => {
  it.each(unsoundFn)(
    'is Unknown for %s',
    async (_, prove, name) => {
      unknownNaming(await Effect.runPromise(prove()), name)
    },
    30_000,
  )

  it('proves a finite parameter returned as Finite, and an arithmetic result', async () => {
    const copied = Fn.make({ x: Schema.Finite }, ({ x }) => x).returns(Schema.Finite)
    const summed = Fn.make({ x: Positive }, ({ x }) => Num.add(x, 1))
      .where(({ x }) => Num.lt(x, 100))
      .returns(Schema.Finite)
    expect(Verdict.isTrue(await Effect.runPromise(Prove.fn(copied)))).toBe(true)
    expect(Verdict.isTrue(await Effect.runPromise(Prove.fn(summed)))).toBe(true)
  }, 30_000)

  it('refutes a result one field of which Tier 3 refutes, beside a field it cannot show', async () => {
    const From = Schema.Struct({ size: Positive, top: Schema.Int.check(Schema.isGreaterThan(10)) })
    const To = Schema.Struct({ size: Schema.Int, top: Schema.Int.check(Schema.isLessThan(5)) })
    const copy = Fn.make({ from: From }, ({ from }) => from).returns(To)
    expect((await Effect.runPromise(Prove.fn(copy)))._tag).toBe('False')
  }, 30_000)

  // Tier 3 leaves each to the solver as `Unknown`, not a gap, so the solver must be asked it. A
  // Schema typed wider than what it admits reaches `returns` with no cast.
  const AOrB: Schema.Codec<string, string> = Schema.Literals(['a', 'b'])
  const NotNull: Schema.Codec<string | null, string | null> = Schema.String
  const leftToTheSolver: ReadonlyArray<readonly [string, Case['prove']]> = [
    [
      'any text returned as one of two literals',
      () => Prove.fn(Fn.make({ s: Schema.String }, ({ s }) => s).returns(AOrB)),
    ],
    [
      'a nullable parameter returned where null is refused',
      () => Prove.fn(Fn.make({ s: Schema.NullOr(Schema.String) }, ({ s }) => s).returns(NotNull)),
    ],
    [
      'any text returned as text of at most four units',
      () =>
        Prove.fn(
          Fn.make({ s: Schema.String }, ({ s }) => s).returns(
            Schema.String.check(Schema.isMaxLength(4)),
          ),
        ),
    ],
    [
      'an obligation of any text as one of two literals',
      () =>
        Prove.fn(
          Fn.make({ s: Schema.String }, ({ s }) => s)
            .returns(AOrB)
            .map(s => s),
        ),
    ],
  ]
  it.each(leftToTheSolver)(
    'does not prove %s',
    async (_, prove) => {
      expect((await Effect.runPromise(prove()))._tag).not.toBe('True')
    },
    30_000,
  )
})

// A constant the checker refutes, alone or in a branch: the solver reads neither an unread filter nor
// that 1.5 is no integer, so the refutation stands, and the solver is asked only whether the branch is taken.
const NotFiveEither = Schema.makeFilter((u: string | number) => u !== 5, { expected: 'not five' })
/** `value`, which `schema` must admit: a witness is a value of the Schemas it is drawn from. */
const admitted = <S extends Schema.Top>(schema: S, value: unknown): S['Type'] => {
  if (!Schema.is(schema)(value)) throw new Error(`the witness ${JSON.stringify(value)} is refused`)
  return value
}
/** That `Prove.fn` refutes `fn` with a witness whose call `runChecked` refuses. */
const refutedWithWitness =
  <P extends Fn.ParamSchemas, R>(fn: Fn.Fn<P, R>) =>
  async () => {
    const verdict = await Effect.runPromise(Prove.fn(fn))
    expect(verdict._tag).toBe('False')
    const witness = Verdict.isFalse(verdict) ? Option.getOrUndefined(verdict.witness) : undefined
    expect(witness).toBeDefined()
    const params = admitted(fn.paramsSchema, under(witness ?? {}, 'params'))
    expect(Result.isFailure(Fn.runChecked(fn, params))).toBe(true)
  }
const OddFive = Fn.make({ n: Small }, () => 5)
const refusedResults: ReadonlyArray<readonly [string, () => Promise<void>]> = [
  ['an unread filter', refutedWithWitness(OddFive.returns(Schema.Number.check(NotFive)))],
  ['isMultipleOf', refutedWithWitness(OddFive.returns(Schema.Int.check(Schema.isMultipleOf(2))))],
  ['a fraction into Int', refutedWithWitness(Fn.make({ n: Small }, () => 1.5).returns(Schema.Int))],
  [
    'an unread filter on a union',
    refutedWithWitness(
      OddFive.returns(Schema.Union([Schema.Int, Schema.String]).check(NotFiveEither)),
    ),
  ],
  [
    'an unread filter in one branch',
    refutedWithWitness(
      Fn.make({ n: Small }, ({ n }) => Expr.when(Ord.gt(n, 50), { then: 5, else: 7 })).returns(
        Schema.Number.check(NotFive),
      ),
    ),
  ],
]

describe('a constant the result or the field refuses', () => {
  it.each(refusedResults)(
    'Prove.fn refutes a result refused by %s, with a witness that replays',
    (_, refutes) => refutes(),
    30_000,
  )

  it.each([
    ['an If', WriteFiveAbove],
    ['an If writing a fraction', WriteFractionAbove],
    ['a Match arm', WriteFiveOnArm],
  ] as const)(
    'Prove.transition refutes %s whose taken branch the Schema refuses, with a witness that replays',
    async (_, transition) => {
      const verdict = await Effect.runPromise(Prove.transition(BranchState, transition))
      expect(verdict._tag).toBe('False')
      const witness = Verdict.isFalse(verdict) ? Option.getOrUndefined(verdict.witness) : undefined
      const before = admitted(BranchState, under(witness ?? {}, 'state'))
      const stepped = Transition.step(transition, before, {})
      expect(refusedInvalid(stepped)).toBe(true)
    },
    30_000,
  )

  it('Prove.machine refutes each such arm', async () => {
    const machine = Machine.make({
      state: BranchState,
      transitions: { above: WriteFiveAbove, arm: WriteFiveOnArm },
    })
    const proof = await Effect.runPromise(Prove.machine(machine))
    expect(proof.entries.map(entry => [entry.tag, entry.status])).toEqual([
      ['above', 'refuted'],
      ['arm', 'refuted'],
    ])
  }, 30_000)

  it('Prove.transition and Prove.fn prove a refused branch the solver shows is never taken', async () => {
    // `2k = 7` has no integer solution, which the intervals do not see.
    const never = Transition.make({
      state: BranchState,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.set(state.x, Expr.when(Eq.equals(Num.mul(state.k, 2), 7), { then: 5, else: 7 })),
      ],
    })
    expect(Abstract.checkTransition(BranchState, never)._tag).toBe('Unknown')
    expect((await Effect.runPromise(Prove.transition(BranchState, never)))._tag).toBe('True')
    const neverFn = Fn.make({ n: Small }, ({ n }) =>
      Expr.when(Eq.equals(Num.mul(n, 2), 7), { then: 5, else: 7 }),
    ).returns(Schema.Number.check(NotFive))
    expect((await Effect.runPromise(Prove.fn(neverFn)))._tag).toBe('True')
  }, 30_000)
})

// The solver reads a number as a real. A goal that holds of every real but is refused for NaN (an
// order over it) is not proved of a field that admits NaN.
const MayBeNaN = Schema.Struct({ x: Schema.Number, done: Schema.Boolean })
const $ = Path.from(MayBeNaN)
const eitherSide = Bool.or(Ord.gt($.x, 0), Ord.lte($.x, 0))
const Finish = Transition.make({
  state: MayBeNaN,
  input: Schema.Struct({}),
  apply: ({ state }) => [Transition.set(state.done, true)],
  ensures: ({ state }) => Bool.or(Ord.gt(state.x, 0), Ord.lte(state.x, 0)),
})

describe('a field that admits NaN', () => {
  it('Prove.invariant does not prove an order over it', async () => {
    unknownNaming(await Effect.runPromise(Prove.invariant(MayBeNaN, eitherSide)), 'NaN')
  }, 30_000)

  it('Prove.transition does not prove an ensures that orders it', async () => {
    unknownNaming(await Effect.runPromise(Prove.transition(MayBeNaN, Finish)), 'NaN')
  }, 30_000)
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
  // H11: Prove.* never returns a bare, witness-free False; when Tier 3 refutes without a witness
  // and no solver is available to build and replay one, the call fails with SolverUnavailableError.
  it('Prove.transition requires the solver for a witness instead of returning bare False (H11)', async () => {
    expect(Verdict.isFalse(Abstract.checkTransition(Capped, Overflow))).toBe(true)
    const outcome = await Effect.runPromise(
      Effect.result(Prove.transition(Capped, Overflow).pipe(Effect.provide(missing))),
    )
    expect(Result.isFailure(outcome) && outcome.failure._tag).toBe('SolverUnavailableError')
  })

  it('Prove.fn requires the solver for a witness instead of returning bare False (H11)', async () => {
    const outcome = await Effect.runPromise(
      Effect.result(
        Prove.fn(OddFive.returns(Schema.Number.check(NotFive))).pipe(Effect.provide(missing)),
      ),
    )
    expect(Result.isFailure(outcome) && outcome.failure._tag).toBe('SolverUnavailableError')
  })

  it('Prove.invariant requires the solver for a witness instead of returning bare False (H11)', async () => {
    const goal = Num.lt(Expr.lit(20), 10)
    expect(Verdict.isFalse(Abstract.checkInvariant(Capped, goal))).toBe(true)
    const outcome = await Effect.runPromise(
      Effect.result(Prove.invariant(Capped, goal).pipe(Effect.provide(missing))),
    )
    expect(Result.isFailure(outcome) && outcome.failure._tag).toBe('SolverUnavailableError')
  })

  it('Prove.transition keeps the Unknown of a check no reader can read', async () => {
    const verdict = await Effect.runPromise(
      Prove.transition(EvenState, BumpEven).pipe(Effect.provide(missing)),
    )
    unknownNaming(verdict, 'an even number')
  })
})
