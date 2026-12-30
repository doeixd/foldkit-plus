# A supplied field in an incomplete union member

[W12 item 78](../workstreams/W12/item-78.md), 2026-12-30. The [written key rule](../../../../packages/metakit/docs/semantics.md) says an untagged union keeps every supplied key declared by any member. [Decision 2](../../metakit-equality-congruence-DESIGN.md) chooses among the members that admit the value. A record with `id` and `x` can belong to the first member and still need the second to say how `x` reads.

## Result

At `370a93c6e`, 22 cases failed and 20 passed in the probe below. The fast typecheck passed. Ten failures concern a plain field and ten an Option. Both orders lose the key in path reads and writes, compiled reads and both step readers. Both orders pass where a complete member declares the supplied field or a literal tag excludes it. The last two cases test a proposed refusal for conflicting partial declarations. The refusal code and place in these two assertions are proposals.

## Decision needed

Keep admission separate from projection. A missing `y` must never make the second member admit the record. A compatible declaration could still supply the conversion for an existing `x`. A read would then need to preserve absence at every other field. A write would have to read back as the supplied declared projection or refuse by name. A merged record alone cannot establish either property.

Before changing decision 2, check the existing ambiguity cases in `logical-union.test.ts`, including a record carrying a truly undeclared key and an empty record admitted with different defaults. Check `covers` separately. The change would reach `placeChoice`, `storeChoice`, the native and portable guides, and the flat record shortcuts. Keep one snapshot per input and one description of a field in every reader. A guide on the wire must remain data.

## Reproduction

Run this probe as `packages/metakit/test/union-supplied.test.ts` with the unit project. The assertions describe proposed outcomes so the failures remain visible.

```ts
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Path, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'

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
    orders: [Union([identified, wrapped]), Union([wrapped, identified])],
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
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.value).toStrictEqual(read)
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

  it('stores their portable forms in a compiled step', () => {
    const result = Compile.transition(step)(before, {})
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.state.row).toStrictEqual(page)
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
```
