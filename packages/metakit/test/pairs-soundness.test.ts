import { Arbitrary, Effect, Option, Result, Schema } from 'effect'
import { describe, expect, expectTypeOf, it } from 'vitest'
import { Bool, Eq, Expr, Path, Sets, Transition as T, Verdict } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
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
    claims: { commutative: true, associative: true },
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
        reader: { id: '@doeixd/metakit/pairs', version: `${PACKAGE_VERSION}+pairs@1` },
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
