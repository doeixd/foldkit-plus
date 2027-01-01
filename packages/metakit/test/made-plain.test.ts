/**
 * `Rec.make`, `arr.append` and `Arr.with` give plain values: an `Option` is its
 * value or null, a set and a keyed list are their elements. The write alone
 * stores one, by the Schema of its place, and does it the same whichever
 * constructor made the value and whether the step is evaluated or compiled.
 * `pnpm mutate packages/metakit/test/made-plain.mutations.ts`
 */
import { Arr, Expr, Path, Rec, Sets, Transition } from '@doeixd/metakit'
import * as Build from '@doeixd/metakit/build'
import * as Compile from '@doeixd/metakit/compile'
import { Text } from '@doeixd/metakit/domain'
import * as Keyed from '@doeixd/metakit/keyed'
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'

const { Int } = Schema
const Sub = Schema.Struct({ id: Text.wellFormed, n: Int })
const Subs = Arr.keyed(Sub, row => row.id)
const Ints = Schema.Array(Int)
const Rows = Schema.Array(Sub)
const Tags = Sets.of(Int)
const sub = [{ id: 's', n: 1 }]
const kept = Keyed.make(Subs, sub)

/** A field: its Schema, the Schema of the plain value it is written from, and plain values with what each is stored as. */
interface Case {
  readonly field: Schema.Top
  readonly plain: Schema.Top
  readonly stored: ReadonlyArray<readonly [unknown, unknown]>
  /** What a record without a value for the field holds, where the field may be left out. */
  readonly left?: object
  /** A set, which no compiled step writes in a record yet: it is refused by name. */
  readonly set?: true
}
const cases: Readonly<Record<string, Case>> = {
  'an Int': { field: Int, plain: Int, stored: [[1, 1]] },
  'NullOr(Int)': {
    field: Schema.NullOr(Int),
    plain: Schema.NullOr(Int),
    stored: [
      [1, 1],
      [null, null],
    ],
  },
  'Option(Int)': {
    field: Schema.Option(Int),
    plain: Schema.NullOr(Int),
    stored: [
      [1, Option.some(1)],
      [null, Option.none()],
    ],
  },
  'a set': {
    set: true,
    field: Tags,
    plain: Ints,
    stored: [
      [[2, 1, 2], new Set([1, 2])],
      [[], new Set()],
    ],
  },
  'Option(a set)': {
    set: true,
    field: Schema.Option(Tags),
    plain: Schema.NullOr(Ints),
    stored: [
      [[1], Option.some(new Set([1]))],
      [null, Option.none()],
    ],
  },
  'a keyed list': { field: Subs, plain: Rows, stored: [[sub, kept]] },
  'optionalKey(Int)': {
    field: Schema.optionalKey(Int),
    plain: Schema.NullOr(Int),
    stored: [[1, 1]],
    left: { id: 'x' },
  },
  'optionalKey(a set)': {
    set: true,
    field: Schema.optionalKey(Tags),
    plain: Schema.NullOr(Ints),
    stored: [[[1], new Set([1])]],
    left: { id: 'x' },
  },
  'optional(Option(Int))': {
    field: Schema.optional(Schema.Option(Int)),
    plain: Schema.NullOr(Int),
    stored: [[1, Option.some(1)]],
    left: { id: 'x', f: Option.none() },
  },
}

describe.each(Object.entries(cases))('a record with a field that is %s', (_, given) => {
  const Row = Schema.Struct({ id: Text.wellFormed, f: given.field })
  const State = Schema.Struct({ one: Row, rows: Schema.Array(Row) })
  const Input = Schema.Struct({ v: given.plain })
  const Env = Schema.Struct({ state: State, input: Input })
  const $ = Path.from(Env)
  type In = typeof Env.Type
  const made = Rec.make(Row, { id: 'x', f: Build.wrap<In, unknown>(Path.nodeOf($.input.v)) })
  const [, first] = given.stored[0]!
  const state: typeof State.Type = {
    one: { id: 'o', f: first },
    rows: [
      { id: 'a', f: first },
      { id: 'b', f: first },
    ],
  }

  const writes = {
    set: Transition.make({
      state: State,
      input: Input,
      apply: ({ state: at }) => [Transition.set(at.one, made)],
    }),
    append: Transition.make({
      state: State,
      input: Input,
      apply: ({ state: at }) => [Transition.append(at.rows, made)],
    }),
    'append of fields': Transition.make({
      state: State,
      input: Input,
      apply: ({ state: at }) => [
        Transition.append(at.rows, { id: 'x', f: Build.wrap<In, unknown>(Path.nodeOf($.input.v)) }),
      ],
    }),
    insert: Transition.make({
      state: State,
      input: Input,
      apply: ({ state: at }) => [Transition.insert(at.rows, made, { key: row => row.id })],
    }),
    setAt: Transition.make({
      state: State,
      input: Input,
      apply: ({ state: at }) => [Transition.setAt(at.rows, 1, made)],
    }),
  }

  it('is made of the plain values it is given', () => {
    for (const [plain] of given.stored)
      expect(Expr.evaluate(made, { state, input: { v: plain } })).toStrictEqual({
        id: 'x',
        // A set's list is its members once each, in order, as a read of the field gives it.
        f: given.set === true && Array.isArray(plain) ? [...new Set(plain)].sort() : plain,
      })
  })

  const wanted: ReadonlyArray<readonly [unknown, unknown]> = [
    ...given.stored.map(([plain, f]) => [plain, { id: 'x', f }] as const),
    ...(given.left === undefined ? [] : [[null, given.left] as const]),
  ]
  const after = (name: string, row: unknown) =>
    name === 'set'
      ? { ...state, one: row }
      : { ...state, rows: name === 'setAt' ? [state.rows[0], row] : [...state.rows, row] }

  it.each(Object.entries(writes))('is stored by its Schema, evaluated: %s', (name, write) => {
    for (const [plain, row] of wanted) {
      const stepped = Result.getOrThrow(Transition.step(write, state, { v: plain })).state
      expect(stepped).toStrictEqual(after(name, row))
      expect(Schema.is(State)(stepped)).toBe(true)
    }
  })

  it.each(Object.entries(writes))(
    'is stored as evaluation stores it, compiled: %s',
    (name, write) => {
      if (name === 'setAt' || given.set === true) {
        expect(() => Compile.transition(write)).toThrow(/arr\.with has no lowering|a declared set/)
        return
      }
      const compiled = Compile.transition(write)
      for (const [plain] of wanted) {
        const input = { v: plain }
        const outcome = compiled(state, input)
        if (!outcome.ok) throw new Error(`the compiled step refused ${JSON.stringify(plain)}`)
        // A page holds a keyed list as a table of its own, so the two are compared as JSON.
        expect(JSON.parse(JSON.stringify(outcome.state))).toStrictEqual(
          JSON.parse(JSON.stringify(Result.getOrThrow(Transition.step(write, state, input)).state)),
        )
      }
    },
  )
})

it('a record gives null for a field that is left out, and its write leaves the key out', () => {
  const Row = Schema.Struct({ id: Int, f: Schema.optionalKey(Int) })
  const State = Schema.Struct({ one: Row })
  const made = Rec.make(Row, { id: 1 })
  expect(Expr.evaluate(made, {})).toStrictEqual({ id: 1, f: null })
  const write = Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.one, made)],
  })
  const step = Result.getOrThrow(Transition.step(write, { one: { id: 0, f: 2 } }, {}))
  expect(step.state).toStrictEqual({ one: { id: 1 } })
})
