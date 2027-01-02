import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Path, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Lowered from '@doeixd/metakit/lowered'

const high = '\ud800'
const low = '\udfff'
const pair = high + low
const replacement = '\ufffd'
const sibling = { [low]: [high] }
const Empty = Schema.Struct({})
const Input = Schema.Struct({ value: Schema.Unknown })
const State = Schema.Struct({ value: Schema.Unknown, sibling: Schema.Unknown })
const value = Path.forSchema(Input).value
const read = Compile.expr(value)
const copy = Transition.make({
  state: State,
  input: Input,
  apply: ({ state, input }) => [Transition.set(state.value, input.value)],
})
const self = Transition.make({
  state: State,
  input: Empty,
  apply: ({ state }) => [Transition.set(state.value, state.value)],
})
const copied = Compile.transition(copy)
const repeated = Compile.transition(self)

describe.each([
  { name: 'array', raw: [high, pair, low], expected: [replacement, pair, replacement] },
  { name: 'record in array', raw: [{ [high]: low }], expected: [{ [replacement]: replacement }] },
  {
    name: 'own __proto__',
    raw: { ['__proto__']: [{ [low]: high }] },
    expected: { ['__proto__']: [{ [replacement]: replacement }] },
  },
  {
    name: 'plain Some-shaped record',
    raw: { _tag: 'Some', value: high },
    expected: { _tag: 'Some', value: replacement },
  },
])('$name', ({ raw, expected }) => {
  const input = { value: raw }
  const start = { value: 1, sibling }
  const stored = { value: raw, sibling }

  it('replaces only lone surrogates on a whole read', () => {
    expect.soft(Expr.evaluate(value, input)).toStrictEqual(expected)
    expect(read(input)).toStrictEqual({ ok: true, value: expected })
  })

  it('writes the read value and leaves the sibling alone', () => {
    const step = Result.getOrThrow(Transition.step(copy, start, input))
    const compiled = copied(start, input)
    if (!compiled.ok) throw compiled.why
    for (const next of [step.state, compiled.state]) {
      expect.soft(next.value).toStrictEqual(expected)
      expect(next.sibling).toStrictEqual({ [low]: [high] })
    }
    expect(sibling).toStrictEqual({ [low]: [high] })
  })

  it('a self-copy changes storage once', () => {
    const step = Result.getOrThrow(Transition.step(self, stored, {}))
    const compiled = repeated(stored, {})
    if (!compiled.ok) throw compiled.why
    for (const next of [step.state, compiled.state]) {
      expect.soft(next).not.toBe(stored)
      expect.soft(next.value).toStrictEqual(expected)
      expect(next.sibling).toStrictEqual({ [low]: [high] })
    }
    const stable = Result.getOrThrow(Transition.step(self, step.state, {}))
    expect(stable.state).toBe(step.state)
    const again = repeated(compiled.state, {})
    if (!again.ok) throw again.why
    expect(again.state).toBe(compiled.state)
  })
})

it.each([
  { name: 'replacement last', record: { [high]: 1, [replacement]: 2 } },
  { name: 'replacement first', record: { [replacement]: 2, [high]: 1 } },
  { name: 'two lone surrogates', record: { [high]: 1, [low]: 2 } },
])('refuses colliding keys at the path, $name', ({ record }) => {
  const input = { value: [record] }
  const start = { value: 1, sibling }
  const stored = { ...input, sibling }
  const refusal = { reason: 'unsupported', at: 'path' }
  const why = { _tag: 'Evaluation', refusal }
  const evaluated = Expr.evalResult(value, input)
  expect.soft(Result.isFailure(evaluated) && evaluated.failure).toMatchObject(refusal)
  expect.soft(read(input)).toMatchObject({ ok: false, refusal })
  for (const step of [Transition.step(copy, start, input), Transition.step(self, stored, {})])
    expect.soft(Result.isFailure(step) && step.failure.why).toMatchObject(why)
  for (const result of [copied(start, input), repeated(stored, {})])
    expect.soft(result).toMatchObject({ ok: false, why })
})

it('reads both the key and the value of a declared string record', () => {
  const Records = Schema.Struct({ index: Schema.Record(Schema.String, Schema.String) })
  const index = Path.forSchema(Records).index
  const source = { index: { [high]: low } }
  const expected = { [replacement]: replacement }
  expect.soft(Expr.evaluate(index, source)).toStrictEqual(expected)
  expect.soft(Compile.expr(index)(source)).toStrictEqual({ ok: true, value: expected })
  // Compiled transitions refuse the whole-state check for an index signature.
  const update = Transition.make({
    state: Records,
    input: Empty,
    apply: ({ state }) => [Transition.set(state.index, state.index)],
  })
  const step = Result.getOrThrow(Transition.step(update, source, {}))
  expect(step.state.index).toStrictEqual(expected)
})

const Rows = Arr.keyed(Schema.Struct({ id: Schema.Int, text: Schema.String }), row => row.id)
const Declared = Schema.Struct({
  texts: Schema.Array(Schema.String),
  nested: Schema.Struct({ wrapped: Schema.Option(Schema.String) }),
  rows: Rows,
})
const paths = Path.forSchema(Declared)
const rows = [
  { id: 2, text: high },
  { id: 1, text: pair },
]
const expectedRows = [
  { id: 2, text: replacement },
  { id: 1, text: pair },
]
const fields = { texts: [high, pair], nested: { wrapped: Option.some(low) } }
const original = { ...fields, rows: Keyed.make(Rows, rows) }
const held = { ...fields, rows: Lowered.keyed('id', rows) }

it('reads a declared array, a nested real Option and whole keyed rows', () => {
  // A term holds no Option, at any depth.
  const expected = { wrapped: replacement }
  expect.soft(Expr.evaluate(paths.texts, original)).toStrictEqual([replacement, pair])
  expect.soft(Expr.evaluate(paths.nested, original)).toStrictEqual(expected)
  const list = Expr.evaluate(paths.rows, original)
  expect.soft(Keyed.isKeyed(list) ? Keyed.toArray(list) : list).toStrictEqual(expectedRows)
  expect
    .soft(Compile.expr(paths.texts)(held))
    .toStrictEqual({ ok: true, value: [replacement, pair] })
  expect.soft(Compile.expr(paths.nested)(held)).toStrictEqual({ ok: true, value: expected })
  const result = Compile.expr(paths.rows)(held)
  if (!result.ok) throw result.refusal
  expect(Lowered.rows('read', result.value)).toStrictEqual(expectedRows)
})

it('a typed self-copy keeps the Option and keyed storage forms', () => {
  const replace = Transition.make({
    state: Declared,
    input: Empty,
    apply: ({ state }) => [
      Transition.set(state.texts, state.texts),
      Transition.set(state.nested, state.nested),
      Transition.set(state.rows, state.rows),
    ],
  })
  const step = Result.getOrThrow(Transition.step(replace, original, {}))
  const compiled = Compile.transition(replace)(held, {})
  if (!compiled.ok) throw compiled.why
  for (const next of [step.state, compiled.state]) {
    expect.soft(next.texts).toStrictEqual([replacement, pair])
    expect.soft(next.nested.wrapped).toStrictEqual(Option.some(replacement))
  }
  expect.soft(Keyed.toArray(step.state.rows)).toStrictEqual(expectedRows)
  expect(Lowered.isTable(compiled.state.rows)).toBe(true)
  expect(Lowered.rows('stored', compiled.state.rows)).toStrictEqual(expectedRows)
})

const Lines = Schema.Struct({
  value: Schema.Array(Schema.Struct({ before: Schema.Int, text: Schema.String })),
})
type Lines = typeof Lines.Type
const lines = Path.forSchema(Lines).value
/** The same list by a path made with no Schema, so the page reads its rows by no guide. */
const untyped = Expr.lift(Path.from(Lines), Path.of<Lines>().value)

describe.each([
  ['reference', Expr.evaluate],
  [
    'compiled',
    <E, A>(term: Expr.Expr<E, A>, env: Compile.Held<E>): unknown => {
      const answer = Compile.expr(term)(env)
      return answer.ok ? answer.value : answer
    },
  ],
])('the %s expression', (_, answer) => {
  /** A record whose `text` is another one when it is asked again, and how often it was asked. */
  const asked = () => {
    const times = { keys: 0, reads: 0 }
    const record = new Proxy(
      { before: 1, text: high },
      {
        ownKeys: target => {
          times.keys++
          return Reflect.ownKeys(target)
        },
        getOwnPropertyDescriptor(target, name) {
          const descriptor = Reflect.getOwnPropertyDescriptor(target, name)
          if (name !== 'text' || descriptor === undefined) return descriptor
          return { ...descriptor, value: ++times.reads === 1 ? high : 'changed' }
        },
      },
    )
    return { record, times }
  }
  const line = { before: 1, text: replacement }

  it('normalizes only the descriptors already read of a record', () => {
    const { record, times } = asked()
    expect(answer(value, { value: record })).toStrictEqual(line)
    expect(times).toEqual({ keys: 1, reads: 1 })
  })

  it.each([
    ['', lines],
    [' read with no Schema', untyped],
  ])('and of the rows a filter kept of a list%s', (_, list) => {
    const { record, times } = asked()
    const kept = Arr.keep(list, each => Bool.not(Eq.is(each.text, 'other')))
    expect(answer(kept, { value: [record] })).toStrictEqual([line])
    expect(times).toEqual({ keys: 1, reads: 1 })
  })
})

it('normalizes set members before deduplicating and sorting their keys', () => {
  const other = '\ue000'
  const input = { value: new Set([{ [high]: 1 }, { [replacement]: 1 }, { [other]: 2 }]) }
  const expected = [{ [other]: 2 }, { [replacement]: 1 }]
  expect(Expr.evaluate(value, input)).toStrictEqual(expected)
  expect(read(input)).toStrictEqual({ ok: true, value: expected })
})
