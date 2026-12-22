import { Arbitrary, Effect, Option, Result, Schema } from 'effect'
import { describe, expect, expectTypeOf, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Path, Sets, Transition as T, Verdict } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Conformance from '@doeixd/metakit/conformance'
import * as Keyed from '@doeixd/metakit/keyed'
import { PACKAGE_VERSION } from '../src/packageVersion.js'
import * as Machine from '@doeixd/metakit/machine'
import * as Operation from '@doeixd/metakit/operation'
import * as Pairs from '@doeixd/metakit/pairs'
import * as Temporal from '@doeixd/metakit/temporal'
import { randomOf } from './support/generateTransitions.js'

const input = Schema.Struct({})
const state = Schema.Struct({ x: Schema.Int })
const once = { seed: 1, runs: 1 }
const options = { ...once, owner: 'pair', checks: 1 }
const set = (x: number) => T.make({ state, input, apply: ({ state }) => [T.set(state.x, x)] })
const start = { state: { x: 0 }, input: {}, supplied: {} }
const root = Path.root<typeof start>()
const atStart = Eq.is(root, start)

describe('a read of the entire transition environment', () => {
  it.each([atStart, Expr.opaque({ reads: [root] }, env => env.state.x === 0)])(
    'keeps guard %$ against every writer',
    guard => {
      const A = T.make({ state, input, when: () => guard, apply: () => [] })
      const B = set(1)
      const machine = Machine.make({ state, transitions: { A, B } })
      expect(T.step(A, start.state, {})._tag).toBe('Success')
      expect(T.step(A, Result.getOrThrow(T.run(B, start.state, {})), {})._tag).toBe('Failure')
      expect(Pairs.commutes(A, B)._tag).toBe('Unknown')
      expect(Temporal.obligations(machine).map(o => o.over)).toContainEqual(['A', 'B'])
      expect(Pairs.owed(machine).map(o => o.over)).toContainEqual(['A', 'B'])
    },
  )

  it('does not decide a toggle idempotent', () => {
    const toggle = T.make({
      state,
      input,
      apply: ({ state }) => [T.set(state.x, Expr.when(atStart, { then: 1, else: 0 }))],
    })
    const first = Result.getOrThrow(T.run(toggle, start.state, {}))
    expect(Result.getOrThrow(T.run(toggle, first, {}))).not.toEqual(first)
    expect(Pairs.idempotent(toggle)._tag).toBe('Unknown')
  })
})

it('compares the contents of sets', () => {
  const state = Schema.Struct({ x: Sets.of(Schema.Literal('x')) })
  const A = T.make({ state, input, apply: ({ state }) => [T.include(state.x, 'x')] })
  const B = T.make({ state, input, apply: ({ state }) => [T.exclude(state.x, 'x')] })
  const m = Machine.make({ state, transitions: { A, B } })
  expect(Pairs.walkPair(m, [m.transitions.A, m.transitions.B], once)).toMatchObject({
    _tag: 'Broken',
    reason: expect.stringContaining('differ in x'),
  })
})

it("does not decide a pair where one arm writes what the other arm's own Schema refuses", () => {
  const Wide = Schema.Struct({ n: Schema.Int, m: Schema.Int })
  const Narrow = Schema.Struct({
    n: Schema.Int.check(Schema.isLessThanOrEqualTo(0)),
    m: Schema.Int,
  })
  // A leaves n = 1, which B's state Schema refuses, so B runs only before A.
  const A = T.make({ state: Wide, input, apply: ({ state }) => [T.set(state.n, 1)] })
  const B = T.make({ state: Narrow, input, apply: ({ state }) => [T.set(state.m, 1)] })
  expect(Verdict.isTrue(Pairs.commutes(A, B))).toBe(false)
  const m = Machine.make({ state: Wide, transitions: { A, B } })
  expect(Pairs.walkPair(m, [m.transitions.A, m.transitions.B])._tag).toBe('Broken')
})

it('compares the signs of zero held in a map', () => {
  const state = Schema.Struct({ m: Schema.ReadonlyMap(Schema.String, Schema.Number) })
  // Two writers that leave `x` as 0 and as -0, in whichever order runs last.
  const writing = (name: string, value: number) =>
    T.opaque({
      name,
      state,
      input,
      reads: () => [],
      writes: ({ state }) => [state.m],
      run: () => ({ m: new Map([['x', value]]) }),
    })
  const m = Machine.make({
    state,
    transitions: { Plus: writing('Plus', 0), Minus: writing('Minus', -0) },
  })
  expect(Pairs.walkPair(m, [m.transitions.Plus, m.transitions.Minus], once)).toMatchObject({
    _tag: 'Broken',
    reason: expect.stringContaining('differ in m'),
  })
})

it('distinguishes NaN from null in state and shows both values', () => {
  const state = Schema.Struct({ x: Schema.NullOr(Schema.Number) })
  const put = (x: number | null) =>
    T.make({ state, input, apply: ({ state }) => [T.set(state.x, x)] })
  const m = Machine.make({ state, transitions: { A: put(NaN), B: put(null) } })
  expect(Pairs.walkPair(m, [m.transitions.A, m.transitions.B], once)).toMatchObject({
    _tag: 'Broken',
    reason: expect.stringContaining('x (null or NaN)'),
  })
})

it('compares the stored sign of a zero inside a list in both readers', () => {
  const state = Schema.Struct({ xs: Schema.Array(Schema.Number) })
  const put = (n: number) => T.make({ state, input, apply: ({ state }) => [T.set(state.xs, [n])] })
  const m = Machine.make({ state, transitions: { A: put(0), B: put(-0) } })
  const { A, B } = m.transitions
  expect(Pairs.walkPair(m, [A, B], once)._tag).toBe('Broken')
  expect(Pairs.commutes(A, B)._tag).toBe('Unknown')
})

it('distinguishes records with the same tag that carry NaN or null', () => {
  const state = Schema.Struct({ flag: Schema.Boolean })
  const read = T.make({
    state,
    input,
    apply: () => [],
    emits: ({ state }) => [T.emit('Seen', { x: Expr.when(state.flag, { then: null, else: NaN }) })],
  })
  const write = T.make({
    state,
    input,
    apply: ({ state }) => [T.set(state.flag, Bool.not(state.flag))],
  })
  const m = Machine.make({ state, transitions: { read, write } })
  const result = Pairs.walkPair(m, [m.transitions.read, m.transitions.write], once)
  expect(result).toMatchObject({
    _tag: 'Broken',
    reason: expect.stringContaining('the records emitted'),
  })
})

it('compares which of two messages with set inputs was refused', () => {
  const state = Schema.Struct({ open: Schema.Boolean })
  const take = T.make({
    state,
    input: Schema.Struct({ tags: Sets.of(Schema.Literal('x')) }),
    when: ({ state }) => state.open,
    apply: ({ state }) => [T.set(state.open, false)],
  })
  const m = Machine.make({ state, transitions: { take } })
  const result = Pairs.walkPair(m, [m.transitions.take, m.transitions.take], { runs: 40 })
  expect(result).toMatchObject({
    _tag: 'Broken',
    reason: expect.stringContaining('which step was refused'),
  })
})

it('reports the missing field on either side of a changed variant', () => {
  const A = Schema.TaggedStruct('A', { a: Schema.Int })
  const B = Schema.TaggedStruct('B', { b: Schema.Int })
  const state = Schema.Union([A, B])
  const m = Machine.make({
    state,
    transitions: {
      A: T.make({ state, input, apply: ({ state }) => [T.replace(state, A, { a: 0 })] }),
      B: T.make({ state, input, apply: ({ state }) => [T.replace(state, B, { b: 0 })] }),
    },
  })
  const result = Pairs.walkPair(m, [m.transitions.A, m.transitions.B], once)
  expect(result).toMatchObject({
    _tag: 'Broken',
    reason: expect.stringContaining('a (<missing> or 0)'),
  })
  expect(result).toMatchObject({ reason: expect.stringContaining('b (0 or <missing>)') })
})

it('runs the supplied operation in both orders of a settlement', () => {
  const f = Operation.define({
    id: 'increment',
    version: 1,
    args: [Schema.Int],
    returns: Schema.Int,
  })
  const foreign = Operation.implementations(
    'inc',
    Operation.implement(f, x => x + 1),
  )
  const A = T.make({ state, input, apply: ({ state }) => [T.set(state.x, f(0))] })
  const m = Machine.make({ state, transitions: { A, B: set(0) } })
  const account = Pairs.settle(m, { ...options, foreign })
  const keys = Artifact.pairKeys(m, Pairs.pairs(m, { foreign }), { foreign, settled: options })
  expect(keys['A/B']).toEqual(Option.none())
  expect(Pairs.walkPair(m, [m.transitions.A, m.transitions.B], { ...once, foreign })._tag).toBe(
    'Broken',
  )
  expect(account.discharges.find(d => d.obligation === 'A/B')).toMatchObject({
    answer: 'order-matters',
    result: { _tag: 'Broken' },
  })
})

it('checks a decision under the same implementation that the caller trusted', () => {
  const op = Operation.define({
    id: 'last',
    version: 1,
    args: [Schema.Int, Schema.Int],
    returns: Schema.Int,
    claims: { commutative: true, associative: true, total: true },
  })
  const foreign = Operation.implementations(
    'last',
    Operation.implement(op, (_, y) => y),
  )
  const put = (n: number) =>
    T.make({ state, input, apply: ({ state }) => [T.combine(state.x, op, n)] })
  const m = Machine.make({ state, transitions: { A: put(1), B: put(2) } })
  const report = Temporal.report(
    Pairs.settle(m, { ...options, foreign, rewritePolicy: Expr.RewritePolicy.trusted }),
  )
  expect(report.refuted.map(p => p.name)).toEqual(['A/B'])
})

it('keeps each ordered tuple distinct even when tags contain separators and escapes', () => {
  const a = set(1)
  const m = Machine.make({ state, transitions: { a, 'a/a': a, 'a/a/a': a, 'a~1a': set(2) } })
  const all = Pairs.pairs(m)
  expect(new Set(all.map(p => p.name)).size).toBe(10)
  expect(all.map(p => p.over)).toContainEqual(['a', 'a/a/a'])
  expect(all.map(p => p.over)).toContainEqual(['a/a', 'a/a'])
  const declared = Pairs.declare(m, options)
  const keys = Artifact.pairKeys(m, all)
  expectTypeOf(keys).toHaveProperty('a/a~1a~1a')
  expectTypeOf(keys).not.toHaveProperty('a/a/a/a')
  expect(new Set(Object.values(keys).map(key => Option.getOrThrow(key))).size).toBe(10)
  expect(declared.decided).toHaveLength(7)
  expect(Temporal.report(Pairs.settle(m, options)).discharged).toHaveLength(3)
})

it('binds the evidence to both ordered contracts, the machine Schema, operation and evaluator', () => {
  const A = set(1)
  const B = set(0)
  const m = Machine.make({ state, transitions: { A, B } })
  const expected = Effect.runSync(
    Effect.gen(function* () {
      return yield* Artifact.evidenceKey({
        fingerprint: (yield* Artifact.transitionHashes(A)).contract,
        reader: { id: '@doeixd/metakit/pairs', version: `${PACKAGE_VERSION}+pairs@6` },
        schemaFingerprint: yield* Artifact.schemaFingerprint(state),
        assumptions: {
          first: 'A',
          second: 'B',
          other: (yield* Artifact.transitionHashes(B)).contract,
          operation: 'commutes',
          evaluation: Expr.EVALUATION_VERSION,
        },
      })
    }),
  )
  expect(Option.isSome(expected)).toBe(true)
  const all = Pairs.pairs(m)
  expect(Artifact.pairKeys(m, all)['A/B']).toEqual(expected)
  const walked = (settled: Pairs.SettleOptions) => Artifact.pairKeys(m, all, { settled })['A/B']
  expect(Option.isSome(walked(options)!)).toBe(true)
  expect(walked(options)).not.toEqual(expected)
  expect(walked({ ...options, seed: 2 })).not.toEqual(walked(options))
  expect(walked({ ...options, runs: 2 })).not.toEqual(walked(options))
})

it('checks both orders, omissions, repeat deliveries and walked outcomes on generated pairs', () => {
  const state = Schema.Struct({
    flag: Schema.Boolean,
    x: Schema.NullOr(Schema.Number),
    tags: Sets.of(Schema.Literal('x')),
  })
  const input = Schema.Struct({ on: Schema.Boolean })
  type Env = T.TransitionEnv<typeof state.Type, typeof input.Type>
  const shapes = [
    T.make({
      state,
      input,
      when: () => Expr.opaque({ reads: [Path.root<Env>()] }, e => e.state.flag),
      apply: () => [],
    }),
    T.make({ state, input, apply: ({ state, input }) => [T.set(state.flag, input.on)] }),
    T.make({ state, input, apply: ({ state }) => [T.set(state.x, NaN)] }),
    T.make({ state, input, apply: ({ state }) => [T.set(state.x, null)] }),
    T.make({ state, input, apply: ({ state }) => [T.include(state.tags, 'x')] }),
    T.make({ state, input, apply: ({ state }) => [T.exclude(state.tags, 'x')] }),
    T.make({
      state,
      input,
      apply: () => [],
      emits: ({ state }) => [T.emit('Read', { x: state.x })],
    }),
  ]
  // Boolean inputs are never replaced with a state leaf by the walk.
  const draw = Arbitrary.all({
    state: Arbitrary.schema(state),
    inputA: Arbitrary.schema(input),
    suppliedA: Arbitrary.schema(Schema.Struct({})),
    inputB: Arbitrary.schema(input),
    suppliedB: Arbitrary.schema(Schema.Struct({})),
  })
  const { pick } = randomOf(12112026)
  const indices = shapes.map((_, i) => i)
  const counts = shapes.map(() => shapes.map(() => 0))
  const answers = { omitted: 0, commutes: 0, idempotent: 0, broken: 0, held: 0 }
  for (let seed = 1; seed <= 400; seed++) {
    const a = pick(indices),
      b = pick(indices)
    const A = shapes[a]!,
      B = shapes[b]!
    counts[a]![b]!++
    const m = Machine.make({ state, transitions: { A, B } })
    const [sample] = Effect.runSync(Arbitrary.sampleEffect(draw, { seed, count: 1, size: 8 }))
    const { state: initial, inputA, inputB } = sample!
    expect(Schema.is(state)(initial)).toBe(true)
    const steps = [
      [A, inputA],
      [B, inputB],
    ] as const
    const order = (indices: ReadonlyArray<0 | 1>) => {
      let at = initial
      const outcomes = new Map<number, unknown>()
      for (const i of indices) {
        const [arm, value] = steps[i]
        const result = T.step(arm, at, value)
        if (Result.isFailure(result)) outcomes.set(i, 'refused')
        else {
          at = result.success.state
          outcomes.set(i, result.success.emitted)
        }
      }
      return { at, outcomes }
    }
    const forward = order([0, 1]),
      backward = order([1, 0])
    const listed = Pairs.pairs(m).find(p => p.name === 'A/B')
    const verdict = Pairs.commutes(A, B)
    if (listed) expect(listed.verdict).toEqual(verdict)
    else answers.omitted++
    if (Verdict.isTrue(verdict)) answers.commutes++
    if (!listed || Verdict.isTrue(verdict)) expect(forward, `seed ${seed}`).toStrictEqual(backward)
    const result = Pairs.walkPair(m, [m.transitions.A, m.transitions.B], { seed, runs: 1 })
    if (Temporal.WalkResult.$is('Broken')(result)) {
      answers.broken++
      expect(forward, `seed ${seed}`).not.toStrictEqual(backward)
    } else {
      answers.held++
      expect(forward, `seed ${seed}`).toStrictEqual(backward)
    }
    for (const [arm, value] of steps) {
      if (!Verdict.isTrue(Pairs.idempotent(arm))) continue
      const first = T.step(arm, initial, value)
      if (Result.isFailure(first)) continue
      answers.idempotent++
      expect(T.step(arm, first.success.state, value), `seed ${seed}`).toStrictEqual(first)
    }
  }
  expect(Math.min(...counts.flat(), ...Object.values(answers))).toBeGreaterThan(0)
})

const runOrder = <S, IA, IB>(
  s0: S,
  first: readonly [string, T.Transition<S, IA, never>, IA],
  second: readonly [string, T.Transition<S, IB, never>, IB],
  options?: Pick<Expr.ReaderOptions, 'foreign'>,
) => {
  const refused: Array<string> = []
  const r1 = T.step(first[1], s0, first[2], undefined, options)
  const s1 = Result.isSuccess(r1) ? r1.success.state : (refused.push(first[0]), s0)
  const r2 = T.step(second[1], s1, second[2], undefined, options)
  const s2 = Result.isSuccess(r2) ? r2.success.state : (refused.push(second[0]), s1)
  return { state: s2, refused }
}

describe('Pairs soundness against Transition.step (H1-H5, L1)', () => {
  it('H1: Pairs.pairs lists disjoint writers under a shared ancestor Schema filter, and omits them without one', () => {
    const Guarded = Schema.Struct({ x: Schema.Int, y: Schema.Int }).check(
      Schema.makeFilter(s => s.x + s.y <= 10),
    )
    const V = Schema.Struct({ v: Schema.Int })
    const SetX = T.make({
      state: Guarded,
      input: V,
      apply: ({ state, input }) => [T.set(state.x, input.v)],
    })
    const SetY = T.make({
      state: Guarded,
      input: V,
      apply: ({ state, input }) => [T.set(state.y, input.v)],
    })
    const M = Machine.make({ state: Guarded, transitions: { SetX, SetY } })

    const ab = runOrder({ x: 0, y: 0 }, ['SetX', SetX, { v: 6 }], ['SetY', SetY, { v: 6 }])
    const ba = runOrder({ x: 0, y: 0 }, ['SetY', SetY, { v: 6 }], ['SetX', SetX, { v: 6 }])
    expect(ab).not.toEqual(ba)

    expect(Pairs.commutes(SetX, SetY)._tag).toBe('Unknown')
    const listed = Pairs.pairs(M).find(p => p.name === 'SetX/SetY')
    expect(listed?.verdict._tag).toBe('Unknown')
    expect(Pairs.owed(M).map(o => o.name)).toContain('SetX/SetY')

    const Plain = Schema.Struct({ x: Schema.Int, y: Schema.Int })
    const PlainX = T.make({
      state: Plain,
      input: V,
      apply: ({ state, input }) => [T.set(state.x, input.v)],
    })
    const PlainY = T.make({
      state: Plain,
      input: V,
      apply: ({ state, input }) => [T.set(state.y, input.v)],
    })
    const PlainM = Machine.make({ state: Plain, transitions: { PlainX, PlainY } })
    expect(Pairs.commutes(PlainX, PlainY)._tag).toBe('True')
    expect(Pairs.pairs(PlainM).find(p => p.name === 'PlainX/PlainY')).toBeUndefined()
  })

  it('H2: combine + combine requires total in addition to commutative and associative', () => {
    const Bounded = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10 }))
    const BoundedAdd = Operation.define({
      id: 'soundness.boundedAdd',
      version: 1,
      args: [Bounded, Bounded] as const,
      returns: Bounded,
      nulls: 'strict',
      claims: { commutative: true, associative: true },
    })
    const BoundedMax = Operation.define({
      id: 'soundness.boundedMax',
      version: 1,
      args: [Bounded, Bounded] as const,
      returns: Bounded,
      nulls: 'strict',
      claims: { commutative: true, associative: true, total: true },
    })
    const foreign = Operation.implementations(
      'soundness',
      Operation.implement(BoundedAdd, (a, b) => a + b),
      Operation.implement(BoundedMax, (a, b) => Math.max(a, b)),
    )
    const checkedAdd = Conformance.checkOperation(BoundedAdd, foreign)
    expect(checkedAdd.ok).toBe(true)
    const checkedMax = Conformance.checkOperation(BoundedMax, foreign)
    expect(checkedMax.ok).toBe(true)

    const S = Schema.Struct({ n: Bounded })
    const V = Schema.Struct({ v: Bounded })
    const AddA = T.make({
      state: S,
      input: V,
      apply: ({ state, input }) => [T.combine(state.n, BoundedAdd, input.v)],
    })
    const AddB = T.make({
      state: S,
      input: V,
      apply: ({ state, input }) => [T.combine(state.n, BoundedAdd, input.v)],
    })
    const MaxA = T.make({
      state: S,
      input: V,
      apply: ({ state, input }) => [T.combine(state.n, BoundedMax, input.v)],
    })
    const MaxB = T.make({
      state: S,
      input: V,
      apply: ({ state, input }) => [T.combine(state.n, BoundedMax, input.v)],
    })

    const ab = runOrder({ n: 0 }, ['AddA', AddA, { v: 6 }], ['AddB', AddB, { v: 7 }], { foreign })
    const ba = runOrder({ n: 0 }, ['AddB', AddB, { v: 7 }], ['AddA', AddA, { v: 6 }], { foreign })
    expect(ab).not.toEqual(ba)

    const addOpts = { foreign, rewritePolicy: Expr.RewritePolicy.verified(checkedAdd.evidence) }
    const addVerdict = Pairs.commutes(AddA, AddB, addOpts)
    expect(addVerdict._tag).toBe('Unknown')
    if (Verdict.isUnknown(addVerdict)) expect(addVerdict.reason).toContain('"total"')
    const M = Machine.make({ state: S, transitions: { AddA, AddB } })
    expect(Pairs.pairs(M, addOpts).find(p => p.name === 'AddA/AddB')?.verdict._tag).toBe('Unknown')

    const maxOpts = { foreign, rewritePolicy: Expr.RewritePolicy.verified(checkedMax.evidence) }
    expect(Pairs.commutes(MaxA, MaxB, maxOpts)._tag).toBe('True')
  })

  it('H3: checksAcross inspects outer Declaration checks on Sets.of and Arr.keyed', () => {
    const SmallSet = Sets.of(Schema.Int).check(Schema.makeFilter(s => s.size <= 1))
    const SetState = Schema.Struct({ tags: SmallSet })
    const Inc1 = T.make({
      state: SetState,
      input,
      apply: ({ state }) => [T.include(state.tags as never, 1)],
    })
    const Inc2 = T.make({
      state: SetState,
      input,
      apply: ({ state }) => [T.include(state.tags as never, 2)],
    })

    const ab = runOrder({ tags: new Set<number>() }, ['Inc1', Inc1, {}], ['Inc2', Inc2, {}])
    const ba = runOrder({ tags: new Set<number>() }, ['Inc2', Inc2, {}], ['Inc1', Inc1, {}])
    expect(ab).not.toEqual(ba)
    expect(Pairs.commutes(Inc1, Inc2)._tag).toBe('Unknown')
    expect(
      Pairs.pairs(Machine.make({ state: SetState, transitions: { Inc1, Inc2 } })).find(
        p => p.name === 'Inc1/Inc2',
      )?.verdict._tag,
    ).toBe('Unknown')

    const PlainSetState = Schema.Struct({ tags: Sets.of(Schema.Int) })
    const P1 = T.make({
      state: PlainSetState,
      input,
      apply: ({ state }) => [T.include(state.tags, 1)],
    })
    const P2 = T.make({
      state: PlainSetState,
      input,
      apply: ({ state }) => [T.include(state.tags, 2)],
    })
    expect(Pairs.commutes(P1, P2)._tag).toBe('True')

    const Row = Schema.Struct({ id: Schema.Int, a: Schema.Int, b: Schema.Int })
    const CheckedItems = Arr.keyed(Row, r => r.id).check(
      Schema.makeFilter(rows => rows.toArray().every(r => r.a + r.b <= 10)),
    )
    const ListState = Schema.Struct({ items: CheckedItems })
    const PatchA = T.make({
      state: ListState,
      input,
      apply: ({ state }) => [T.patch(state.items as never, 1 as never, () => ({ a: 6 }))],
    })
    const PatchB = T.make({
      state: ListState,
      input,
      apply: ({ state }) => [T.patch(state.items as never, 1 as never, () => ({ b: 6 }))],
    })
    const s0 = { items: Keyed.make(CheckedItems, [{ id: 1, a: 0, b: 0 }]) }
    expect(runOrder(s0, ['PatchA', PatchA, {}], ['PatchB', PatchB, {}])).not.toEqual(
      runOrder(s0, ['PatchB', PatchB, {}], ['PatchA', PatchA, {}]),
    )
    expect(Pairs.commutes(PatchA, PatchB)._tag).toBe('Unknown')
  })

  it('H4: unwrapped preserves checks attached to Schema.Option wrappers', () => {
    const CheckedOptSet = Schema.Option(Sets.of(Schema.Int)).check(
      Schema.makeFilter(opt => Option.isNone(opt) || opt.value.size <= 1),
    )
    const SetState = Schema.Struct({ tags: CheckedOptSet })
    const Inc1 = T.make({
      state: SetState,
      input,
      apply: ({ state }) => [T.include(state.tags as never, 1)],
    })
    const Inc2 = T.make({
      state: SetState,
      input,
      apply: ({ state }) => [T.include(state.tags as never, 2)],
    })
    const sSet = { tags: Option.some(new Set<number>()) }
    expect(runOrder(sSet, ['Inc1', Inc1, {}], ['Inc2', Inc2, {}])).not.toEqual(
      runOrder(sSet, ['Inc2', Inc2, {}], ['Inc1', Inc1, {}]),
    )
    expect(Pairs.commutes(Inc1, Inc2)._tag).toBe('Unknown')
    expect(
      Pairs.pairs(Machine.make({ state: SetState, transitions: { Inc1, Inc2 } })).find(
        p => p.name === 'Inc1/Inc2',
      )?.verdict._tag,
    ).toBe('Unknown')

    const PlainOptSet = Schema.Struct({ tags: Schema.Option(Sets.of(Schema.Int)) })
    const P1 = T.make({
      state: PlainOptSet,
      input,
      apply: ({ state }) => [T.include(state.tags as never, 1)],
    })
    const P2 = T.make({
      state: PlainOptSet,
      input,
      apply: ({ state }) => [T.include(state.tags as never, 2)],
    })
    expect(Pairs.commutes(P1, P2)._tag).toBe('True')

    const Row = Schema.Struct({ id: Schema.Int, a: Schema.Int, b: Schema.Int })
    const Items = Arr.keyed(Row, r => r.id)
    const CheckedOptItems = Schema.Option(Items).check(
      Schema.makeFilter(
        opt => Option.isNone(opt) || opt.value.toArray().every(r => r.a + r.b <= 10),
      ),
    )
    const ListState = Schema.Struct({ items: CheckedOptItems })
    const PatchA = T.make({
      state: ListState,
      input,
      apply: ({ state }) => [T.patch(state.items as never, 1 as never, () => ({ a: 6 }))],
    })
    const PatchB = T.make({
      state: ListState,
      input,
      apply: ({ state }) => [T.patch(state.items as never, 1 as never, () => ({ b: 6 }))],
    })
    const sList = { items: Option.some(Keyed.make(Items, [{ id: 1, a: 0, b: 0 }])) }
    expect(runOrder(sList, ['PatchA', PatchA, {}], ['PatchB', PatchB, {}])).not.toEqual(
      runOrder(sList, ['PatchB', PatchB, {}], ['PatchA', PatchA, {}]),
    )
    expect(Pairs.commutes(PatchA, PatchB)._tag).toBe('Unknown')
  })

  it('H5: nested patch + removeWhere catches kind, literal, nullability, and Sets.of refusals', () => {
    // 1. Kind refusal (Finite 1.5 into Int)
    const IntRow = Schema.Struct({ id: Schema.Int, a: Schema.Int })
    const IntState = Schema.Struct({ items: Schema.Array(IntRow) })
    const PatchInt = T.make({
      state: IntState,
      input: Schema.Struct({ a: Schema.Finite }),
      apply: ({ state, input }) => [
        T.patch(state.items, 1, () => ({ a: input.a }), { key: r => r.id }),
      ],
    })
    const RemoveInt = T.make({
      state: IntState,
      input,
      apply: ({ state }) => [T.remove(state.items, 1, { key: r => r.id })],
    })
    expect(
      runOrder(
        { items: [{ id: 1, a: 0 }] },
        ['PatchInt', PatchInt, { a: 1.5 }],
        ['RemoveInt', RemoveInt, {}],
      ),
    ).not.toEqual(
      runOrder(
        { items: [{ id: 1, a: 0 }] },
        ['RemoveInt', RemoveInt, {}],
        ['PatchInt', PatchInt, { a: 1.5 }],
      ),
    )
    expect(Pairs.commutes(PatchInt, RemoveInt)._tag).toBe('Unknown')
    expect(
      Pairs.pairs(Machine.make({ state: IntState, transitions: { PatchInt, RemoveInt } })).find(
        p => p.name === 'PatchInt/RemoveInt',
      )?.verdict._tag,
    ).toBe('Unknown')

    // Valid commuting control: Int into Int passes Schema
    const PatchValidInt = T.make({
      state: IntState,
      input: Schema.Struct({ a: Schema.Int }),
      apply: ({ state, input }) => [
        T.patch(state.items, 1, () => ({ a: input.a }), { key: r => r.id }),
      ],
    })
    expect(Pairs.commutes(PatchValidInt, RemoveInt)._tag).toBe('True')

    // 2. Literal refusal ('closed' into Literal('open'))
    const LitRow = Schema.Struct({ id: Schema.Int, status: Schema.Literal('open') })
    const LitState = Schema.Struct({ items: Schema.Array(LitRow) })
    const PatchLit = T.make({
      state: LitState,
      input,
      apply: ({ state }) => [
        T.patch(state.items, 1, () => ({ status: 'closed' as 'open' }), { key: r => r.id }),
      ],
    })
    const RemoveLit = T.make({
      state: LitState,
      input,
      apply: ({ state }) => [T.remove(state.items, 1, { key: r => r.id })],
    })
    expect(
      runOrder(
        { items: [{ id: 1, status: 'open' as const }] },
        ['PatchLit', PatchLit, {}],
        ['RemoveLit', RemoveLit, {}],
      ),
    ).not.toEqual(
      runOrder(
        { items: [{ id: 1, status: 'open' as const }] },
        ['RemoveLit', RemoveLit, {}],
        ['PatchLit', PatchLit, {}],
      ),
    )
    expect(Pairs.commutes(PatchLit, RemoveLit)._tag).toBe('Unknown')

    // 3. Nullability refusal (NullOr(String) null into String)
    const StrRow = Schema.Struct({ id: Schema.Int, name: Schema.String })
    const StrState = Schema.Struct({ items: Schema.Array(StrRow) })
    const PatchNull = T.make({
      state: StrState,
      input: Schema.Struct({ name: Schema.NullOr(Schema.String) }),
      apply: ({ state, input }) => [
        T.patch(state.items, 1, () => ({ name: input.name as never }), { key: r => r.id }),
      ],
    })
    const RemoveStr = T.make({
      state: StrState,
      input,
      apply: ({ state }) => [T.remove(state.items, 1, { key: r => r.id })],
    })
    expect(
      runOrder(
        { items: [{ id: 1, name: 'a' }] },
        ['PatchNull', PatchNull, { name: null }],
        ['RemoveStr', RemoveStr, {}],
      ),
    ).not.toEqual(
      runOrder(
        { items: [{ id: 1, name: 'a' }] },
        ['RemoveStr', RemoveStr, {}],
        ['PatchNull', PatchNull, { name: null }],
      ),
    )
    expect(Pairs.commutes(PatchNull, RemoveStr)._tag).toBe('Unknown')

    // 4. Sets.of refusal (Array(Number) [NaN] into Sets.of(Int)) and fieldWriteSteady on Sets.of
    const IntSet = Sets.of(Schema.Int)
    const SetRow = Schema.Struct({ id: Schema.Int, tags: IntSet })
    const SetRowState = Schema.Struct({ items: Schema.Array(SetRow) })
    const PatchTagsBad = T.make({
      state: SetRowState,
      input: Schema.Struct({ tags: Schema.Array(Schema.Number) }),
      apply: ({ state, input }) => [
        T.patch(state.items, 1, () => ({ tags: input.tags as never }), { key: r => r.id }),
      ],
    })
    const PatchTagsSameSchema = T.make({
      state: SetRowState,
      input: Schema.Struct({ tags: IntSet }),
      apply: ({ state, input }) => [
        T.patch(state.items, 1, () => ({ tags: input.tags }), { key: r => r.id }),
      ],
    })
    const RemoveSetRow = T.make({
      state: SetRowState,
      input,
      apply: ({ state }) => [T.remove(state.items, 1, { key: r => r.id })],
    })
    expect(
      runOrder(
        { items: [{ id: 1, tags: new Set([1]) }] },
        ['PatchTagsBad', PatchTagsBad, { tags: [NaN] }],
        ['RemoveSetRow', RemoveSetRow, {}],
      ),
    ).not.toEqual(
      runOrder(
        { items: [{ id: 1, tags: new Set([1]) }] },
        ['RemoveSetRow', RemoveSetRow, {}],
        ['PatchTagsBad', PatchTagsBad, { tags: [NaN] }],
      ),
    )
    expect(Pairs.commutes(PatchTagsBad, RemoveSetRow)._tag).toBe('Unknown')
    expect(Pairs.commutes(PatchTagsSameSchema, RemoveSetRow)._tag).toBe('Unknown')
  })

  it('L1: same-operation compares descriptor identity, not just foreignName', () => {
    const opA = Operation.define({
      id: 'soundness.twin',
      version: 1,
      args: [Schema.Int, Schema.Int],
      returns: Schema.Int,
      claims: { commutative: true, associative: true, total: true },
    })
    const opB = Operation.define({
      id: 'soundness.twin',
      version: 1,
      args: [Schema.Int, Schema.Int],
      returns: Schema.Int,
      claims: { commutative: true, associative: true, total: true },
    })
    const A = T.make({ state, input, apply: ({ state }) => [T.combine(state.x, opA, 1)] })
    const B = T.make({ state, input, apply: ({ state }) => [T.combine(state.x, opB, 2)] })
    const verdict = Pairs.commutes(A, B, { rewritePolicy: Expr.RewritePolicy.trusted })
    expect(verdict._tag).toBe('Unknown')
    if (Verdict.isUnknown(verdict)) expect(verdict.reason).toContain('different definitions')
  })
})
