import { Effect, Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Expr, Node, Path, Transition } from '@doeixd/metakit'
import { coreArity, coreOps, sameAnswer, sameRead } from '@doeixd/metakit/build'
import { checkTransitionMutants } from '@doeixd/metakit/conformance'
import { sameToReaders } from '../src/mutantOutcome.js'

const State = Schema.Struct({
  n: Schema.Int,
  note: Schema.optionalKey(Schema.NullOr(Schema.Int)),
  held: Schema.Option(Schema.Int),
})
const states: ReadonlyArray<typeof State.Type> = [
  { n: -0, held: Option.none() },
  { n: 0, note: null, held: Option.none() },
  { n: 0, note: 1, held: Option.none() },
  { n: 0, held: Option.some(1) },
  { n: 1, held: Option.none() },
]

it('two states compare alike exactly when no primitive distinguishes their reads', () => {
  const { state } = Path.forSchema(Schema.Struct({ state: State }))
  const reads = states.map(each => {
    const env = { state: each }
    return [
      Result.getOrThrow(Expr.evalResult(state, env)),
      Result.getOrThrow(Expr.evalResult(state.n, env)),
      Result.getOrThrow(Expr.evalResult(state.note, env)),
      Result.getOrThrow(Expr.evalResult(state.held, env)),
    ]
  })
  const operands = reads.flat()
  const observe = (value: unknown) =>
    Object.values(coreOps).flatMap(op => {
      const length = coreArity[op.id]
      return Array.from({ length }, (_, position) =>
        // Include every read as the other operand, so eq.is can witness every unequal pair.
        operands.map(other =>
          Node.apply(
            op,
            Array.from({ length }, (_, at) => (at === position ? value : other)),
          ),
        ),
      ).flat()
    })
  const observations = reads.map(parts => parts.flatMap(observe))
  states.forEach((left, i) =>
    states.forEach((right, j) => {
      const agree = observations[i]!.every((answer, at) => sameAnswer(answer, observations[j]![at]))
      expect(sameToReaders(State.ast, left, right), `states ${i}, ${j}`).toBe(agree)
    }),
  )
})

it('a report kills a dropped write only when it changes what a term reads', async () => {
  const Outer = Schema.Struct({ row: State })
  const write = Transition.make({
    state: Outer,
    input: Outer,
    apply: ({ state, input }) => [Transition.set(state.row, input.row)],
  })
  const report = await Effect.runPromise(
    checkTransitionMutants(Outer, write, {
      kinds: ['drop-write'],
      // Writing an omitted key over null removes it. The reverse write can retain omission.
      cases: [states[0]!, states[2]!].map(row => ({ state: { row: states[1]! }, input: { row } })),
    }),
  )
  expect(report.entries.map(entry => entry.status)).toMatchObject([
    { _tag: 'Killed', killer: { _tag: 'Evaluation', envIndex: 1 } },
  ])
})

it('a NUL in a sibling cannot make a zero sign observable or mask an unsupported map', () => {
  const readable = Schema.Struct({ text: Schema.String, n: Schema.Int })
  expect(sameToReaders(readable.ast, { text: '\0', n: -0 }, { text: '\0', n: 0 })).toBe(true)
  const withMap = Schema.Struct({
    text: Schema.String,
    map: Schema.ReadonlyMap(Schema.String, Schema.Int),
  })
  const at = (n: number) => ({ text: '\0', map: new Map([['x', n]]) })
  expect(sameRead(withMap.ast, at(1), at(1))).toMatchObject({
    reason: 'unsupported',
    at: 'sameRead',
  })
  expect(sameToReaders(withMap.ast, at(1), at(1))).toBe(true)
  expect(sameToReaders(withMap.ast, at(-0), at(0))).toBe(false)
})

it('readable non-finite numbers compare even beside a changed zero sign', () => {
  const schema = Schema.Struct({ n: Schema.Int, value: Schema.Number })
  expect(sameRead(schema.ast, { n: -0, value: NaN }, { n: 0, value: NaN })).toBe(true)
  expect(sameRead(schema.ast, { n: -0, value: NaN }, { n: 0, value: Infinity })).toBe(false)
})

it('refused reads still distinguish different stored states', () => {
  const ambiguous = Schema.Union([
    Schema.Struct({ n: Schema.Int, a: Schema.optionalKey(Schema.Int) }),
    Schema.Struct({ n: Schema.Int, b: Schema.optionalKey(Schema.Int) }),
  ])
  expect(Node.isRefusal(sameRead(ambiguous.ast, { n: 1 }, { n: 1 }))).toBe(true)
  expect(sameToReaders(ambiguous.ast, { n: 1 }, { n: 1 })).toBe(true)
  expect(sameToReaders(ambiguous.ast, { n: 1 }, { n: 2 })).toBe(false)
})

it('screening and comparison share one observation of each aliased field', () => {
  const row = Schema.Struct({ n: Schema.Int })
  let descriptors = 0
  let reads = 0
  const value = new Proxy(
    { n: 1 },
    {
      getOwnPropertyDescriptor(target, key) {
        if (key === 'n') descriptors++
        return Reflect.getOwnPropertyDescriptor(target, key)
      },
      get(target, key) {
        if (key === 'n') reads++
        return Reflect.get(target, key)
      },
    },
  )
  expect(sameRead(row.ast, value, value)).toBe(true)
  expect({ descriptors, reads }).toEqual({ descriptors: 1, reads: 0 })
})

it('a declared symbol field is part of a state comparison', () => {
  const key = Symbol('item')
  const state = Schema.Struct({ [key]: Schema.Int })
  expect(sameRead(state.ast, { [key]: 1 }, { [key]: 2 })).toBe(false)
})
