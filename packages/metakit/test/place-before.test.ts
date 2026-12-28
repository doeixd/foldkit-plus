/**
 * What stood at a place decides the absence a write stores there, and what
 * stood is one answer for every place (`src/placeBefore.ts`). The table is
 * generated: every form a field may hold a value or none in, `Some(null)` and
 * `Some(undefined)` among them, in each kind of place that can hold it. The
 * laws are the document's (`docs/semantics.md`, "No value") and name no
 * reader, so two readers that agree on a wrong answer fail as well.
 *
 * `pnpm mutate packages/metakit/test/place-before.mutations.ts`.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Rec, Sets, Transition } from '@doeixd/metakit'
import type { NoSupplied } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import { readHeldPath } from '../src/nodeText.js'
import { Absent } from '../src/absent.js'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'
import { Path } from '@doeixd/metakit'
import { Text } from '@doeixd/metakit/domain'
import { LowerUnsupportedError } from '@doeixd/metakit/pass'
import { sameStored } from '../src/storedSame.js'
import { fields, order, rowIn, type Form } from './support/absenceFields.js'
import { show } from './support/holdLaw.js'

type Value = Schema.Codec<unknown>
const NoInput = Schema.Struct({})

/** A place's Schema and each value it may hold. `gone` stands for a key left out. */
interface Place {
  readonly label: string
  readonly schema: Value
  readonly holds: ReadonlyArray<unknown>
}
const gone = Symbol('a key left out')
const formValue = (form: Form): unknown => (form === 'left out' ? gone : rowIn[form].a)

const places: ReadonlyArray<Place> = [
  ...fields.map(({ label, schema, admits, value }) => ({
    label,
    schema,
    holds: [...admits.map(formValue), value],
  })),
  {
    label: 'Option(NullOr(Int))',
    schema: Schema.Option(Schema.NullOr(Schema.Int)),
    holds: [Option.none(), Option.some(null), Option.some(1)],
  },
  {
    label: 'Option(UndefinedOr(Int))',
    schema: Schema.Option(Schema.UndefinedOr(Schema.Int)),
    holds: [Option.none(), Option.some(undefined), Option.some(1)],
  },
]

const Wrapped = (schema: Value): Schema.Codec<{ readonly id: string; readonly a?: unknown }> =>
  Schema.Struct({ id: Schema.String, a: schema })
const row = (id: string, a: unknown) => (a === gone ? { id } : { id, a })

/** Each kind of place, by the Schema of what holds it and a value of that Schema. */
const holders: Readonly<
  Record<
    string,
    { readonly schema: (place: Value) => Value; readonly value: (held: unknown) => unknown }
  >
> = {
  'a field of a record': { schema: Wrapped, value: held => row('k', held) },
  'a field of a variant': {
    schema: place =>
      Schema.Union([
        Schema.Struct({ _tag: Schema.Literal('On'), id: Schema.String, a: place }),
        Schema.Struct({ _tag: Schema.Literal('Off') }),
      ]),
    value: held => ({ _tag: 'On', ...row('k', held) }),
  },
  'a field of a record in an Option': {
    schema: place => Schema.Option(Wrapped(place)),
    value: held => Option.some(row('k', held)),
  },
  'a row of a list': {
    schema: place => Schema.Array(Wrapped(place)),
    value: held => [row('k', held)],
  },
  'an element of a list': { schema: place => Schema.Array(place), value: held => [held] },
  'a position of a tuple': { schema: place => Schema.Tuple([place]), value: held => [held] },
  'an entry of a record': {
    schema: place => Schema.Record(Schema.String, place),
    value: held => ({ k: held }),
  },
  'an element of a set': { schema: place => Sets.of(place), value: held => new Set([held]) },
}
const declined = ['an element of a set', 'an entry of a record']
const keysOf = (holder: string): boolean => holder.includes('field') || holder.includes('row')

/** What a read makes of a value: every absence is nothing, and a Some of one is not. */
const readsAs = (value: unknown): unknown => {
  if (value === null || value === undefined || value === gone) return 'nothing'
  if (Option.isOption(value))
    return Option.isNone(value) ? 'nothing' : ['some', readsAs(value.value)]
  return value
}

type Step<S> = Transition.Transition<S, {}, never, NoSupplied>
/** The state each reader leaves; none for a program `Compile` declines by name. */
const leaves = <S>(
  step: Step<S>,
  state: NoInfer<S>,
  compile: () => (state: NoInfer<S>, input: {}) => Compile.Outcome<unknown, unknown>,
): ReadonlyArray<readonly [string, unknown]> => {
  const stepped = Result.getOrThrow(Transition.step(step, state, {})).state
  try {
    const out = compile()(state, {})
    return [
      ['step', stepped],
      ['compiled', out.ok ? out.state : out.why],
    ]
  } catch (error) {
    if (error instanceof LowerUnsupportedError) return [['step', stepped]]
    throw error
  }
}

interface Pair {
  readonly x: unknown
  readonly y: unknown
}
interface Case {
  readonly name: string
  readonly state: Schema.Codec<Pair>
  readonly from: Pair
  /** A state whose `x` holds `held`. */
  readonly over: (held: unknown) => Pair
  readonly given: unknown
  readonly holds: ReadonlyArray<unknown>
}
const casesOf = (holder: string): ReadonlyArray<Case> => {
  const { schema, value } = holders[holder]!
  return places.flatMap(place => {
    // Only a key of a struct can be left out: an element or an entry has no such place.
    if (!keysOf(holder) && place.holds.includes(gone)) return []
    const state: Schema.Codec<Pair> = Schema.Struct({
      x: schema(place.schema),
      y: schema(place.schema),
    })
    const { holds } = place
    return holds.flatMap(stood =>
      holds.map(given => ({
        name: `${place.label}: ${String(show(given))} over ${String(show(stood))}`,
        state,
        from: { x: value(stood), y: value(given) },
        over: (held: unknown) => ({ x: value(held), y: value(given) }),
        given,
        holds,
      })),
    )
  })
}

describe('a write over what stood at a place', () => {
  it.each(Object.keys(holders))('%s: x := y reads as y, and x := x changes nothing', holder => {
    const wrong: Array<string> = []
    const cases = casesOf(holder)
    let compiled = 0
    for (const { name, state, from, over, given, holds } of cases) {
      const copy = Transition.make({
        state,
        input: NoInput,
        apply: $ => [Transition.set($.state.x, $.state.y)],
      })
      const back = Transition.make({
        state,
        input: NoInput,
        apply: $ => [Transition.set($.state.x, $.state.x)],
      })
      // A null takes the form of an absence; any other value is stored as it is given.
      const right = holds
        .filter(held => (given === null ? readsAs(held) === 'nothing' : Object.is(held, given)))
        .map(over)
      for (const [reader, after] of leaves(copy, from, () => Compile.transition(copy))) {
        if (reader === 'compiled') compiled++
        if (!right.some(each => sameStored(each, after)))
          wrong.push(`${reader}, ${name}: ${String(show(after))}`)
      }
      for (const [reader, after] of leaves(back, from, () => Compile.transition(back)))
        if (after !== from) wrong.push(`${reader}, ${name} given back: ${String(show(after))}`)
    }
    expect(wrong).toEqual([])
    expect(cases.length).toBeGreaterThan(40)
    // `Compile` declines a declared set and a record of any keys by name.
    if (!declined.includes(holder)) expect(compiled).toBeGreaterThan(10)
  })

  it.each(Object.keys(holders))(
    '%s: what an opaque body leaves is stored as it left it',
    holder => {
      const wrong: Array<string> = []
      for (const { name, state, from, over, given } of casesOf(holder)) {
        const leave = Transition.opaque({
          name: 'leave',
          state,
          input: NoInput,
          reads: $ => [$.state.y],
          writes: $ => [$.state.x],
          run: each => ({ ...each, x: each.y }),
        })
        const after = Result.getOrThrow(Transition.step(leave, from, {})).state
        if (!sameStored(after, over(given))) wrong.push(`${name}: ${String(show(after))}`)
      }
      expect(wrong).toEqual([])
    },
  )
})

/** The fields a row may hold more than one absence at: where a wrong row's form shows. */
const several = fields.filter(({ admits }) => admits.length > 1)

describe('a row keeps its own form wherever it stands, and a new row has none to keep', () => {
  const Row = (schema: Value) => Wrapped(schema)
  const pairs = several.flatMap(field =>
    field.admits.flatMap(first => field.admits.map(second => ({ field, first, second }))),
  )

  it('in a list, after the row before it is removed', () => {
    const wrong: Array<string> = []
    for (const { field, first, second } of pairs) {
      const state = Schema.Struct({ rows: Schema.Array(Row(field.schema)) })
      const remove = Transition.make({
        state,
        input: NoInput,
        apply: $ => [Transition.remove($.state.rows, 'a')],
      })
      const kept = row('b', formValue(second))
      const from = { rows: [row('a', formValue(first)), kept] }
      for (const [reader, after] of leaves(remove, from, () => Compile.transition(remove)))
        if (!sameStored(after, { rows: [kept] }))
          wrong.push(`${reader}, ${field.label}, ${second} after ${first}: ${String(show(after))}`)
    }
    expect(wrong).toEqual([])
    expect(pairs.length).toBeGreaterThan(50)
  })

  it('in a patched list, at the fields the patch does not write', () => {
    const wrong: Array<string> = []
    for (const field of several) {
      const each = Schema.Struct({ id: Schema.String, n: Schema.Int, a: field.schema })
      const typed: Schema.Codec<{ readonly id: string; readonly n: number; readonly a?: unknown }> =
        each
      const state = Schema.Struct({ rows: Schema.Array(typed) })
      const count = Transition.make({
        state,
        input: NoInput,
        apply: $ => [Transition.patch($.state.rows, 'a', () => ({ n: 2 }))],
      })
      for (const form of field.admits) {
        const from = { rows: [{ n: 1, ...row('a', formValue(form)) }] }
        const right = { rows: [{ n: 2, ...row('a', formValue(form)) }] }
        for (const [reader, after] of leaves(count, from, () => Compile.transition(count)))
          if (!sameStored(after, right))
            wrong.push(`${reader}, ${field.label}, ${form}: ${String(show(after))}`)
      }
    }
    expect(wrong).toEqual([])
  })

  it('in a keyed list, where another row stood at its index', () => {
    const wrong: Array<string> = []
    for (const field of several) {
      const Rows = Arr.keyed(Row(field.schema), each => each.id)
      const state = Schema.Struct({ rows: Rows })
      const write = Transition.make({
        state,
        input: Schema.Struct({}),
        apply: $ => [Transition.set($.state.rows, [{ id: 'new', a: null }])],
      })
      const fresh = formValue(order.find(form => field.admits.includes(form))!)
      for (const form of field.admits) {
        const from = { rows: Keyed.make(Rows, [row('old', formValue(form))]) }
        const stepped = Result.getOrThrow(Transition.step(write, from, {})).state
        if (!sameStored(stepped, { rows: Keyed.make(Rows, [row('new', fresh)]) }))
          wrong.push(`${field.label}, ${form}: ${String(show(stepped))}`)
      }
    }
    expect(wrong).toEqual([])
  })

  const Note = Schema.NullOr(Schema.UndefinedOr(Schema.String))
  it('in a list keyed by several fields, in both readers', () => {
    const Rows = Arr.keyed(
      Schema.Struct({ a: Text.wellFormed, b: Text.wellFormed, note: Note }),
      Key.by(each => [each.a, each.b]),
    )
    const state = Schema.Struct({ rows: Rows })
    const second = Transition.make({
      state,
      input: NoInput,
      apply: $ => [
        Transition.set(
          $.state.rows,
          Arr.keep($.state.rows, r => Eq.is(r.a, '2')),
        ),
      ],
    })
    const kept = { a: '2', b: '2', note: null }
    const from = { rows: Keyed.make(Rows, [{ a: '1', b: '1', note: undefined }, kept]) }
    const right = { rows: Keyed.make(Rows, [kept]) }
    const compiled = Compile.transition(second)(from, {})
    expect(sameStored(Result.getOrThrow(Transition.step(second, from, {})).state, right)).toBe(true)
    expect(compiled.ok && sameStored(compiled.state, right)).toBe(true)
  })

  it('a row a body rebuilds in Machine.each, or in the list whole, is stored as it was left', () => {
    const Each = Schema.Struct({
      id: Schema.String,
      note: Schema.optionalKey(Schema.NullOr(Schema.String)),
    })
    const Rows = Arr.keyed(Each, each => each.id)
    const state = Schema.Struct({ rows: Rows })
    const from = { rows: Keyed.make(Rows, [{ id: '1' }]) }
    const right = { rows: Keyed.make(Rows, [{ id: '1', note: null }]) }
    const clear = Transition.opaque({
      name: 'clear',
      state: Each,
      input: NoInput,
      reads: () => [],
      writes: $ => [$.state.note],
      run: each => ({ ...each, note: null }),
    })
    const placed = Machine.each(
      Path.from(state).rows,
      Machine.make({ state: Each, transitions: { clear } }),
    ).transitions.clear
    const whole = Transition.opaque({
      name: 'whole',
      state,
      input: NoInput,
      reads: () => [],
      writes: $ => [$.state.rows],
      run: () => right,
    })
    const placedAfter = Result.getOrThrow(Transition.step(placed, from, { id: '1' })).state
    const wholeAfter = Result.getOrThrow(Transition.step(whole, from, {})).state
    expect(placedAfter.rows.toArray()).toStrictEqual([{ id: '1', note: null }])
    expect(wholeAfter.rows.toArray()).toStrictEqual([{ id: '1', note: null }])
  })
})

describe('a union of Options holds what one Option of the union holds', () => {
  const Either = Schema.NullOr(
    Schema.Union([
      Schema.Option(Schema.Struct({ a: Schema.String })),
      Schema.Option(Schema.Struct({ b: Schema.Number })),
    ]),
  )
  const state = Schema.Struct({ x: Either })
  const write = Transition.make({
    state,
    input: NoInput,
    apply: $ => [Transition.set($.state.x, { b: 1 })],
  })
  it.each([
    ['a null', { x: null }],
    ['a none', { x: Option.none() }],
    ['the other member', { x: Option.some({ a: 'q' }) }],
    ['the same value', { x: Option.some({ b: 1 }) }],
  ])('written over %s', (_, from) => {
    const right = { x: Option.some({ b: 1 }) }
    const compiled = Compile.transition(write)(from, {})
    expect(Result.getOrThrow(Transition.step(write, from, {})).state).toStrictEqual(right)
    expect(compiled.ok && compiled.state).toStrictEqual(right)
  })

  it('holds what is inside as the member that takes it says', () => {
    // Typed alike, so one may be written onto the other: a null here, an undefined there.
    type Inside = { readonly a: number | null | undefined }
    const Inner: Schema.Codec<Inside> = Schema.Struct({ a: Schema.UndefinedOr(Schema.Int) })
    const Given: Schema.Codec<Inside> = Schema.Struct({ a: Schema.NullOr(Schema.Int) })
    const inside = Schema.Struct({
      x: Schema.Union([Schema.Option(Inner), Schema.Option(Schema.String)]),
      y: Given,
    })
    const put = Transition.make({
      state: inside,
      input: NoInput,
      apply: ({ state }) => [Transition.set(state.x, state.y)],
    })
    const from = { x: Option.none(), y: { a: null } }
    const right = { ...from, x: Option.some({ a: undefined }) }
    const compiled = Compile.transition(put)(from, {})
    expect(Result.getOrThrow(Transition.step(put, from, {})).state).toStrictEqual(right)
    expect(compiled.ok && compiled.state).toStrictEqual(right)
  })
})

describe('a body that leaves Absent', () => {
  const state = Schema.Struct({ gone: Schema.optionalKey(Schema.Unknown), kept: Schema.Unknown })
  const leave = (key: 'gone' | 'kept', value: unknown) =>
    Transition.step(
      Transition.opaque({
        name: 'leave',
        state,
        input: NoInput,
        reads: () => [],
        writes: $ => [$.state[key]],
        run: each => ({ ...each, [key]: value }),
      }),
      { gone: 1, kept: 1 },
      {},
    )

  it('deletes an optional key, is refused at any other, and is a value inside one', () => {
    expect(Result.getOrThrow(leave('gone', Absent)).state).toStrictEqual({ kept: 1 })
    expect(leave('kept', Absent)).toMatchObject({ failure: { why: { _tag: 'Invalid' } } })
    const inside = { a: Absent }
    expect(Result.getOrThrow(leave('kept', inside)).state).toStrictEqual({ gone: 1, kept: inside })
  })
})

describe('a body that changes an undeclared key', () => {
  const state = Schema.Struct({ a: Schema.Number, extra: Schema.optional(Schema.String) })
  type State = typeof state.Type
  const starts: ReadonlyArray<readonly [string, State, State]> = [
    ['adds an own undefined', { a: 1 }, { a: 2, extra: undefined }],
    ['drops an own undefined', { a: 1, extra: undefined }, { a: 2 }],
  ]
  it.each(starts)('%s', (_, from, to) => {
    const stray = Transition.opaque({
      name: 'stray',
      state,
      input: NoInput,
      reads: () => [],
      writes: $ => [$.state.a],
      run: () => to,
    })
    expect(() => Transition.step(stray, from, {})).toThrow('wrote "extra"')
  })
})

describe('a value the interpreter and a page read alike', () => {
  it('text a fold gives back is well formed', () => {
    const state = Schema.Struct({
      words: Schema.Array(Schema.String),
      found: Schema.NullOr(Schema.String),
    })
    const from = { words: ['\ud800'], found: null }
    const right = { words: ['\ud800'], found: '\ufffd' }
    expect(readHeldPath(from, ['words', '0'])).toBe(right.found)
    const find = Transition.make({
      state,
      input: NoInput,
      apply: $ => [
        Transition.set(
          $.state.found,
          Arr.find($.state.words, word => Eq.is(word, '\ufffd')),
        ),
      ],
    })
    for (const [reader, after] of leaves(find, from, () => Compile.transition(find)))
      expect(after, reader).toStrictEqual(right)
  })

  it('a field a record is built with holds an undefined as undefined', () => {
    const Item = Schema.Struct({ x: Schema.UndefinedOr(Schema.String) })
    const state = Schema.Struct({ item: Item, count: Schema.Number })
    const made = Rec.make(Item, { x: null })
    const when = Transition.make({
      state,
      input: NoInput,
      when: $ => Eq.is($.state.item, made),
      apply: $ => [Transition.set($.state.count, 1)],
    })
    const from = { item: { x: undefined }, count: 0 }
    const after = leaves(when, from, () => Compile.transition(when))
    expect(after.map(([reader]) => reader)).toEqual(['step', 'compiled'])
    for (const [reader, left] of after) expect(left, reader).toStrictEqual({ ...from, count: 1 })
    expect(Compile.expr(made)({})).toStrictEqual({ ok: true, value: Expr.eval(made, {}) })
  })
})
