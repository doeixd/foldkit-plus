// Decision 327. Admission and the projection of a supplied key can need different members.
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Path, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import { printed } from './support/stepReaders.js'

const { Int, Struct, Union } = Schema
const identified = Struct({ id: Int })
const point = Struct({ x: Int, y: Int })
const wrapped = Struct({ x: Schema.Option(Int), y: Int })
const complete = Struct({ id: Int, x: Int })
const tag = Schema.TaggedStruct('ID', identified.fields)
const other = Schema.TaggedStruct('Point', wrapped.fields)
const given = { id: 1, x: 2 }
const stored = { id: 1, x: Option.some(2) }
const plain = { id: 1, x: { _tag: 'Some', value: 2 } }
const identity = { _tag: 'ID', id: 1 } as const
const partial = [Union([identified, wrapped]), Union([wrapped, identified])]

const forms = [
  {
    name: 'missing y leaves x intact',
    orders: [Union([identified, point]), Union([point, identified])],
    read: given,
    held: given,
    page: given,
  },
  {
    name: 'missing y still requires the Option around x',
    orders: partial,
    read: given,
    held: stored,
    page: plain,
  },
  {
    name: 'the complete member determines the storage of a shared x',
    orders: [Union([complete, wrapped]), Union([wrapped, complete])],
    read: given,
    held: given,
    page: given,
  },
  {
    name: 'a tag excludes the other variant’s x',
    orders: [Union([tag, other]), Union([other, tag])],
    read: identity,
    held: identity,
    page: identity,
  },
]

const cases = forms.flatMap(({ orders, ...form }) =>
  [...orders].map((row, order) => ({ ...form, row, order })),
)

describe.each(cases)('$name in member order $order', ({ row, read, held, page }) => {
  const state = Struct({ row })
  const path = Path.from(state).row
  const before = { row: { _tag: 'ID', id: 0, x: 0 } } as const
  const value = { ...identity, x: 2, extra: 3 }

  it('reads the supplied fields alone', () => {
    const start = { row: { x: stored.x, ...held, extra: 3 } }
    expect(Path.get(path, start)).toStrictEqual(Option.some(read))
  })

  it('reads their portable forms', () => {
    const start = { row: { x: plain.x, ...page, extra: 3 } }
    const result = Compile.expr(path)(start)
    if (!result.ok) throw result.refusal
    expect(result.value).toStrictEqual(read)
  })

  it('writes only the declared keys', () => {
    const next = Path.set(path, before, value)
    expect(next.row).toStrictEqual(held)
  })

  const step = Transition.make({
    state,
    input: Struct({}),
    apply: ({ state }) => [Transition.set(state.row, value)],
  })

  it('stores the supplied fields in a step', () => {
    expect(Result.getOrThrow(Transition.step(step, before, {})).state.row).toStrictEqual(held)
  })

  it('stores the host and printed representations in a compiled step', async () => {
    const run = Compile.transition(step)
    const host = run(before, {})
    if (!host.ok) throw host.why
    expect.soft(host.state.row).toStrictEqual(held)
    const result = (await printed(run))(before, {})
    if (!result.ok) throw result.why
    expect(result.state).toStrictEqual({ row: page })
  })
})

describe.each(partial)('Option with a missing y in member order %#', row => {
  const state = Struct({ row })
  const path = Path.from(state).row

  it('requires the stored form even when no extra keys need removing', () => {
    expect(Path.set(path, { row: { id: 0 } }, given).row).toStrictEqual(stored)
  })

  const copy = Transition.make({
    state,
    input: Struct({}),
    apply: ({ state }) => [Transition.set(state.row, state.row)],
  })
  const run = Compile.transition(copy)

  it.each([
    { name: 'omitted', native: { id: 1 }, portable: { id: 1 } },
    { name: 'None', native: { id: 1, x: Option.none() }, portable: { id: 1, x: { _tag: 'None' } } },
    { name: 'Some', native: stored, portable: plain },
  ])('preserves $name on self-copy in both readers', ({ native, portable }) => {
    const next = Result.getOrThrow(Transition.step(copy, { row: native }, {}))
    expect.soft(next.state.row).toStrictEqual(native)
    const result = run({ row: portable }, {})
    if (!result.ok) throw result.why
    expect(result.state.row).toStrictEqual(portable)
  })
})

const third = Struct({ x: Int, z: Int })

it.each([Union([identified, wrapped, third]), Union([third, wrapped, identified])])(
  'refuses conflicting partial declarations of x in order %#',
  row => {
    const state = Struct({ row })
    const start = { row: { id: 0 } }
    const step = Transition.make({
      state,
      input: Struct({}),
      apply: ({ state }) => [Transition.set(state.row, given)],
    })
    const why = { _tag: 'Evaluation', refusal: { reason: 'unsupported', at: 'path' } }
    expect.soft(() => Path.set(Path.from(state).row, start, given)).toThrow(/union/)
    expect.soft(Transition.step(step, start, {})).toMatchObject({ failure: { why } })
    expect.soft(Compile.transition(step)(start, {})).toMatchObject({ ok: false, why })
  },
)

const missing = Struct({ z: Schema.Option(Int), y: Int })
const converted = Struct({ id: Int, x: Schema.Option(Int) })
const withNull = { ...given, z: null }

// This member admits an absent or bare null z. Once the writer has wrapped
// z, reading the projected record alone can no longer see the disagreement.
const beforeWrapping = identified.check(
  Schema.makeFilter(row => !Object.hasOwn(row, 'z') || Reflect.get(row, 'z') === null),
)

it.each([
  Union([identified, complete, missing]),
  Union([missing, complete, identified]),
  Union([beforeWrapping, complete, missing]),
  Union([missing, complete, beforeWrapping]),
])('refuses disagreement before supplementing an explicit null in order %#', row => {
  const path = Path.from(Struct({ row })).row
  expect(() => Path.set(path, { row: given }, withNull)).toThrow(/union/)
})

it.each([Union([converted, complete, missing]), Union([missing, complete, converted])])(
  'an admitting declaration wins over a conversion of x in order %#',
  row => {
    const state = Struct({ row })
    const before = { row: given }
    const held = { ...given, z: Option.none() }
    expect(Path.set(Path.from(state).row, before, withNull).row).toStrictEqual(held)
    const step = Transition.make({
      state,
      input: Struct({}),
      apply: ({ state }) => [Transition.set(state.row, withNull)],
    })
    expect(Result.getOrThrow(Transition.step(step, before, {})).state.row).toStrictEqual(held)
    const host = Compile.transition(step)(before, {})
    if (!host.ok) throw host.why
    expect(host.state.row).toStrictEqual(held)
  },
)

it('projects a nested supplemental field without its undeclared keys', () => {
  const nested = Struct({ x: Struct({ v: Schema.Option(Int) }), y: Int })
  const row = Union([identified, nested])
  const path = Path.from(Struct({ row })).row
  const given = { id: 1, x: { v: 2, extra: 3 } }
  const next = Path.set(path, { row: { id: 0 } }, given)
  expect(next.row).toStrictEqual({ id: 1, x: { v: Option.some(2) } })
})
