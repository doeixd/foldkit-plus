/**
 * `Transition.opaque` with a declared write inside a list: the body's other
 * changes are still found, row by row, in a plain array and in a keyed list.
 */
import { Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Path, Transition } from '@doeixd/metakit'
import * as Keyed from '@doeixd/metakit/keyed'

const Row = Schema.Struct({
  id: Schema.String,
  n: Schema.Int,
  note: Schema.optionalKey(Schema.String),
})
type Row = typeof Row.Type
const Rows = Arr.keyed(Row, each => each.id)
const State = Schema.Struct({ rows: Rows, list: Schema.Array(Row) })

const first: Row = { id: 'a', n: 1, note: 'x' }
const second: Row = { id: 'b', n: 1 }
const start = { rows: Keyed.make(Rows, [first, second]), list: [first, second] }

/** A step whose body makes `change` of both lists, and declares the first row's `n` and `note` in each. */
const stepping = (change: (rows: ReadonlyArray<Row>) => ReadonlyArray<Row>, at: 'rows' | 'list') =>
  Transition.step(
    Transition.opaque({
      name: 'change',
      state: State,
      input: Schema.Struct({}),
      reads: () => [],
      writes: ({ state }) => [
        Path.compose(state.rows, Path.make(['0', 'n'])),
        Path.compose(state.rows, Path.make(['0', 'note'])),
        Path.compose(state.list, Path.make(['0', 'n'])),
        Path.compose(state.list, Path.make(['0', 'note'])),
      ],
      run: state =>
        at === 'rows'
          ? { ...state, rows: Keyed.make(Rows, change(Keyed.toArray(state.rows))) }
          : { ...state, list: change(state.list) },
    }),
    start,
    {},
  )

describe.each(['rows', 'list'] as const)('a declared write inside `%s`', at => {
  const rowsOf = (stepped: ReturnType<typeof stepping>) => {
    const { state } = Result.getOrThrow(stepped)
    return at === 'rows' ? Keyed.toArray(state.rows) : state.list
  }

  it('is taken, with every row the body copied and did not change', () => {
    const stepped = stepping(([a, b]) => [{ ...a!, n: 9 }, { ...b! }], at)
    expect(rowsOf(stepped)).toEqual([{ ...first, n: 9 }, second])
    expect(Keyed.isKeyed(Result.getOrThrow(stepped).state.rows)).toBe(true)
  })

  it('leaves out a key the body left out', () => {
    expect(rowsOf(stepping(([, b]) => [{ id: 'a', n: 1 }, b!], at))).toEqual([
      { id: 'a', n: 1 },
      second,
    ])
  })

  it.each<readonly [string, (rows: ReadonlyArray<Row>) => ReadonlyArray<Row>, string]>([
    ['another field of the row', ([a, b]) => [{ ...a!, id: 'c' }, b!], '0.id'],
    [
      'another row',
      ([a, b]) => [
        { ...a!, n: 9 },
        { ...b!, n: 9 },
      ],
      '1.n',
    ],
    ['the order of the rows', ([a, b]) => [b!, a!], '0.id'],
    ['a row more', rows => [...rows, { id: 'c', n: 1 }], ''],
    ['a row fewer', ([a]) => [a!], ''],
  ])('refuses a body that changes %s', (_, change, place) => {
    const stray = place === '' ? at : `${at}.${place}`
    expect(() => stepping(change, at)).toThrow(`wrote "${stray}", which its writes do not name`)
  })
})

it('takes a declared write inside a tuple, and refuses its other element', () => {
  const Pair = Schema.Struct({ pair: Schema.Tuple([Row, Row]) })
  const stepped = (run: (state: typeof Pair.Type) => typeof Pair.Type) =>
    Transition.step(
      Transition.opaque({
        name: 'pair',
        state: Pair,
        input: Schema.Struct({}),
        reads: () => [],
        writes: ({ state }) => [state.pair[0].n],
        run,
      }),
      { pair: [first, second] },
      {},
    )
  const taken = stepped(({ pair: [a, b] }) => ({ pair: [{ ...a, n: 9 }, b] }))
  expect(Result.getOrThrow(taken).state).toEqual({ pair: [{ ...first, n: 9 }, second] })
  expect(() => stepped(({ pair: [a, b] }) => ({ pair: [a, { ...b, n: 9 }] }))).toThrow(
    'wrote "pair.1.n"',
  )
})
