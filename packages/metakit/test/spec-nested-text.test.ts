import { Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Expr, Path, Transition } from '../src/index.js'
import { evaluate, Refused } from './spec/evaluate.js'
import { specStep } from './support/specStep.js'

const high = '\ud800'
const low = '\udc00'
const replacement = '\ufffd'
const pair = high + low
const collision = { [high]: 1, [replacement]: 2 }
const refused = Refused.named('unsupported', 'path')
const Source = Schema.Struct({ source: Schema.Unknown })
const read = (source: unknown) =>
  evaluate(Path.nodeOf(Path.forSchema(Source).source), Source, { source })

it.each([
  ['a lone high half and its replacement', collision],
  ['the same entries in reverse order', { [replacement]: 2, [high]: 1 }],
  ['two different lone halves with equal values', { [high]: 1, [low]: 1 }],
  ['a record inside an array', [{ row: collision }]],
  ['a record inside a nested Some', { row: Option.some(collision) }],
] as const)('the specification refuses colliding keys in %s', (_, value) => {
  expect(read(value)).toEqual(Result.fail(refused))
})

it('refuses a collision in a declared dictionary even inside a row', () => {
  const schema = Schema.Struct({ rows: Schema.Array(Schema.Record(Schema.String, Schema.Int)) })
  const { rows } = Path.forSchema(schema)
  const env = { rows: [collision] }
  expect(evaluate(Path.nodeOf(rows), schema, env)).toEqual(Result.fail(refused))
  expect(Expr.evalResult(rows, env)).toMatchObject({
    failure: { reason: 'unsupported', at: 'path' },
  })
})

it('repairs lone halves in keys and values without disturbing pairs or special keys', () => {
  const input = [{ [high]: low, [pair]: pair, ['__proto__']: high, constructor: low }]
  expect(read(input)).toEqual(
    Result.succeed([
      {
        [replacement]: replacement,
        [pair]: pair,
        ['__proto__']: replacement,
        constructor: replacement,
      },
    ]),
  )
  expect(input[0]![high]).toBe(low)
})

it('keeps an Option inside a value no Schema describes, and a plain Some-shaped record plain', () => {
  const input = {
    rows: [Option.some({ [low]: high }), Option.none()],
    plain: { _tag: 'Some', value: low },
  }
  expect(read(input)).toEqual(
    Result.succeed({
      rows: [Option.some({ [replacement]: replacement }), Option.none()],
      plain: { _tag: 'Some', value: replacement },
    }),
  )
  const unchanged = { row: { [pair]: pair } }
  expect(Result.getOrThrow(read(unchanged))).toEqual(unchanged)
})

it('opens an intermediate Option and reads only the selected field', () => {
  const State = Schema.Struct({
    parent: Schema.Option(Schema.Struct({ selected: Schema.String, sibling: Schema.Unknown })),
  })
  const path = Path.forSchema(State).parent.selected
  const parent = Option.some({ selected: low, sibling: collision })
  expect(evaluate(Path.nodeOf(path), State, { parent })).toEqual(Result.succeed(replacement))
  expect(evaluate(Path.nodeOf(path), State, { parent: Option.none() })).toEqual(
    Result.succeed(null),
  )
})

it('writing a whole value back preserves the state only when nested Some text needs no repair', () => {
  const copy = Transition.make({
    state: Source,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.source, state.source)],
  })
  const unchanged = { source: { row: Option.some(pair) } }
  const changed = { source: { row: Option.some(high) } }
  const kept = Result.getOrThrow(specStep(copy, unchanged, {}, {}))
  const repaired = Result.getOrThrow(specStep(copy, changed, {}, {}))
  expect(kept.state).toBe(unchanged)
  expect(repaired.state).toEqual({ source: { row: Option.some(replacement) } })
  expect(Result.getOrThrow(Transition.step(copy, unchanged, {})).state).toBe(kept.state)
  expect(Result.getOrThrow(Transition.step(copy, changed, {})).state).toEqual(repaired.state)
})

it('distinguishes a collision from an undeclared Option', () => {
  expect(read(Option.some(collision))).toEqual(
    Result.fail(Refused.unstated('an Effect Option read where the Schema declares none')),
  )
})

it('the specification refuses the write at evaluation and leaves unread text alone', () => {
  const copy = Transition.make({
    state: Schema.Struct({ target: Schema.Unknown, sibling: Schema.Unknown }),
    input: Source,
    apply: ({ state, input }) => [Transition.set(state.target, input.source)],
  })
  const start = { target: 0, sibling: collision }
  expect(specStep(copy, start, { source: [collision] }, {})).toEqual(
    Result.fail({ _tag: 'Evaluation', refusal: refused }),
  )
  const after = Result.getOrThrow(specStep(copy, start, { source: [high] }, {}))
  expect(after.state).toEqual({ target: [replacement], sibling: collision })
})
