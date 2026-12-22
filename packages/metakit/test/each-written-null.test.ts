/**
 * A child's write of a row field stores under `Machine.each` what the child's
 * own step stores, whatever form the field's Schema gives a null (a key left
 * out, an `undefined`, a none, the null itself). Each such form, crossed with
 * a row that holds a value there and one that holds the absence, and with a
 * written null and a written value. The compiled step leaves the same row.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Compile from '../src/compile.js'
import { Arr, Path, Transition } from '../src/index.js'
import * as Keyed from '../src/keyed.js'
import * as Machine from '../src/machine.js'

type Field = Schema.Codec<unknown>
type Row = { readonly id: string; readonly f?: unknown }

interface Form {
  readonly field: Field
  /** Rows of the field: one holding a value, and one for each absence it is asked over. */
  readonly rows: ReadonlyArray<Row>
}

const { Int, NullOr, optional, optionalKey, UndefinedOr } = Schema
const one = { id: 'k', f: 1 }
const some = { id: 'k', f: Option.some(1) }
const none = { id: 'k', f: Option.none() }
const gone = { id: 'k' }

const forms: Readonly<Record<string, Form>> = {
  'NullOr(Int)': { field: NullOr(Int), rows: [one, { id: 'k', f: null }] },
  'Option(Int)': { field: Schema.Option(Int), rows: [some, none] },
  'optionalKey(Int)': { field: optionalKey(Int), rows: [one, gone] },
  'optional(Int)': {
    field: optional(Int),
    rows: [one, gone, { id: 'k', f: undefined }],
  },
  'UndefinedOr(Int)': {
    field: UndefinedOr(Int),
    rows: [one, { id: 'k', f: undefined }],
  },
  'optionalKey(NullOr(Int))': {
    field: optionalKey(NullOr(Int)),
    rows: [one, gone, { id: 'k', f: null }],
  },
  'optional(Option(Int))': {
    field: optional(Schema.Option(Int)),
    rows: [some, none, gone],
  },
}

/** A machine over rows whose field is `field`, its transition declared over `armField`. */
const placedOver = (field: Field, armField: Field = field) => {
  const Row: Schema.Codec<Row> = Schema.Struct({ id: Schema.String, f: field })
  const Arm: Schema.Codec<Row> = Schema.Struct({ id: Schema.String, f: armField })
  const Rows = Arr.keyed(Row, row => row.id)
  const Table = Schema.Struct({ rows: Rows })
  const child = Machine.make({
    state: Row,
    transitions: {
      set: Transition.make({
        state: Arm,
        input: Schema.Struct({ v: NullOr(Int) }),
        apply: ({ state, input }) => [Transition.set(state.f, input.v)],
      }),
    },
  })
  return {
    child: child.transitions,
    placed: Machine.each(Path.from(Table).rows, child).transitions,
    table: (row: Row) => ({ rows: Keyed.make(Rows, [row]) }),
  }
}

describe.each(Object.entries(forms))('a child writes a row field %s', (_, form) => {
  const { child, placed, table } = placedOver(form.field)

  it.each(form.rows.flatMap(row => [null, 2].map(v => ({ row, v }))))(
    'and Machine.each keeps the row its own step gives: $row <- $v',
    ({ row, v }) => {
      const alone = Result.getOrThrow(Transition.step(child.set, row, { v })).state
      const start = table(row)
      const { state } = Result.getOrThrow(Transition.step(placed.set, start, { id: 'k', v }))
      const [kept] = state.rows.toArray()
      // Strict: a key left out and a held `undefined` are two rows.
      expect(kept).toStrictEqual(alone)
      if (alone === row) expect(state).toBe(start)
    },
  )

  it('and the compiled step leaves the same rows', () => {
    const compiled = Compile.transition(placed.set)
    for (const row of form.rows)
      for (const v of [null, 2]) {
        const alone = Result.getOrThrow(Transition.step(child.set, row, { v })).state
        const out = compiled(table(row), { id: 'k', v })
        expect(out).toMatchObject({ ok: true })
        if (out.ok) expect(out.state.rows.toArray()).toStrictEqual([alone])
      }
  })
})

it('a null a row field holds no absence for is refused at the field, as Invalid', () => {
  const { placed, table } = placedOver(Int)
  const refused = Transition.step(placed.set, table(one), { id: 'k', v: null })
  expect(Result.isFailure(refused) ? refused.failure.why : undefined).toMatchObject({
    _tag: 'Invalid',
    at: [{ name: 'rows' }, { key: 'k' }, { name: 'f' }],
  })
})

/**
 * Known entries for row 296 step 3: a placed write is held by the plan of the
 * list's row, and the child's own step by the plan of the Schema its
 * transition declares, so where the two hold an absence in different forms
 * one of them refuses the null. Each must still differ; a step that closes
 * one moves its row to `forms`.
 */
describe('a transition declared over another form of absence than its row', () => {
  const { NullishOr } = Schema
  it.each([
    {
      arm: 'NullishOr(Int)',
      armField: NullishOr(Int),
      row: 'UndefinedOr(Int)',
      rowField: UndefinedOr(Int),
      aloneTakes: false,
      placedTakes: true,
    },
    {
      arm: 'UndefinedOr(Int)',
      armField: UndefinedOr(Int),
      row: 'NullishOr(Int)',
      rowField: NullishOr(Int),
      aloneTakes: true,
      placedTakes: false,
    },
  ])('known entry: $arm over a row of $row', ({ armField, rowField, aloneTakes, placedTakes }) => {
    const { child, placed, table } = placedOver(rowField, armField)
    const alone = Transition.step(child.set, one, { v: null })
    const there = Transition.step(placed.set, table(one), { id: 'k', v: null })
    expect([Result.isSuccess(alone), Result.isSuccess(there)]).toEqual([aloneTakes, placedTakes])
  })
})
