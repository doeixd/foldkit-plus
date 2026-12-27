/** A write takes what a read of its place gives, or a value of the place's own Schema type. A term takes only the first. */
import { Option, Schema } from 'effect'
import { Arr, Eq, Expr, Path, Sets, Transition } from '@doeixd/metakit'
import * as Keyed from '../src/keyed.js'

const Lines = Arr.keyed(Schema.Struct({ id: Schema.Int }), each => each.id)
const Row = Schema.Struct({
  note: Schema.Option(Schema.String),
  tags: Sets.of(Schema.String),
  lines: Lines,
})
const State = Schema.Struct({
  row: Row,
  rows: Schema.Array(Row),
  pair: Schema.Tuple([Schema.String, Row]),
})
const row: typeof Row.Type = {
  note: Option.some('a'),
  tags: new Set(['b']),
  lines: Keyed.make(Lines, [{ id: 1 }]),
}
const read = { note: 'a', tags: ['b'], lines: [{ id: 1 }] }

Transition.make({
  state: State,
  input: Schema.Struct({}),
  apply: ({ state }) => [
    Transition.set(state.row, row),
    Transition.set(state.row, read),
    Transition.set(state.row.lines, row.lines),
    Transition.set(state.row.tags, row.tags),
    Transition.append(state.rows, row),
    Transition.append(state.rows, read),
    Transition.setAt(state.rows, 0, row),
    Transition.setAt(state.pair, 1, row),
    // @ts-expect-error position 0 holds text
    Transition.setAt(state.pair, 0, row),
    // @ts-expect-error a note is text
    Transition.set(state.row, { ...row, note: Option.some(1) }),
    // @ts-expect-error a row of the list is no list
    Transition.append(state.rows, [row]),
  ],
})

const $ = Path.from(State)
declare const state: typeof State.Type
Path.set($, state, state)
Path.set($.row, state, row)
Path.set($.row, state, read)
// @ts-expect-error a row has these fields
Path.set($.row, state, { note: Option.none() })

// A term compares what is read: the array of the rows, the text or null.
Eq.is($.row.lines, [{ id: 1 }])
Eq.is($.row.note, null)
// @ts-expect-error a held list is no value of a term
Eq.is($.row.lines, row.lines)
// @ts-expect-error an Option is no value of a term
Eq.is($.row.note, Option.some('a'))
Expr.lift($.row, Path.root<typeof Row.Type>())
Expr.lift(
  Path.from(Schema.Struct({ row: Schema.Option(Row) })).row,
  Path.root<typeof Row.Type | null>(),
)
