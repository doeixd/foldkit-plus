/**
 * The platform's own lists (`setItems`, `mapItems` and `scratch` in
 * `platform.ts`) hold no method of an array, so that no caller's code runs for
 * them. Read as an array of ours, one threw `items.slice is not a function` out
 * of a step that stored a set whose member a write holds in another form (#950).
 *
 * Mutations: `pnpm mutate packages/metakit/test/platform-lists.mutations.ts`.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Eq, Expr, Path, Sets, Transition } from '@doeixd/metakit'
import * as Lowered from '@doeixd/metakit/lowered'
import { checkOf } from '../src/checkOf.js'
import { sameLive } from '../src/journalSame.js'
import { listOf, scratch, setItems } from '../src/platform.js'
import { sameStored } from '../src/storedSame.js'
import { admits } from '../src/valueCheck.js'
import { NothingStood } from '../src/placeBefore.js'
import { plainHeld } from '../src/writeHoldRun.js'
import { writePlanOf } from '../src/writeHoldsOf.js'

const Row = Schema.Struct({ id: Schema.Int, note: Schema.optionalKey(Schema.Option(Schema.Int)) })
type Row = typeof Row.Type
const Rows = Sets.of(Row)

const State = Schema.Struct({
  bare: Row,
  list: Schema.Array(Row),
  set: Rows,
  inOption: Schema.Option(Rows),
  inList: Schema.Array(Rows),
  ofLists: Sets.of(Schema.Array(Row)),
  ofSets: Sets.of(Rows),
})
type State = typeof State.Type

const everywhere = (row: Row): State => ({
  bare: row,
  list: [row],
  set: new Set([row]),
  inOption: Option.some(new Set([row])),
  inList: [new Set([row])],
  ofLists: new Set([[row]]),
  ofSets: new Set([new Set([row])]),
})

const more: Row & { readonly more: number } = { id: 2, more: 1 }
const noted: Row & { readonly more: number } = { id: 2, note: Option.some(3), more: 1 }
// What code outside the types leaves: a null, which the Schema holds as a none.
const foreign: Row = JSON.parse('{ "id": 2, "note": null }')

const members: ReadonlyArray<readonly [name: string, given: Row, stored: Row]> = [
  ['as its Schema declares it', { id: 2 }, { id: 2 }],
  ['with a key its Schema does not declare', more, { id: 2 }],
  ['with a null its Schema holds as a none', foreign, { id: 2, note: Option.none() }],
  ['with both a key too many and a held value', noted, { id: 2, note: Option.some(3) }],
]

describe('a write stores a member of a set as it stores the same record anywhere else', () => {
  it.each(members)('%s', (_, given, stored) => {
    const leave = Transition.opaque({
      name: 'Leave',
      state: State,
      input: Schema.Struct({}),
      reads: () => [],
      writes: ({ state }) => [
        state.bare,
        state.list,
        state.set,
        state.inOption,
        state.inList,
        state.ofLists,
        state.ofSets,
      ],
      run: () => everywhere(given),
    })
    const left = Result.getOrThrow(Transition.step(leave, everywhere({ id: 1 }), {})).state
    expect(left).toEqual(everywhere(stored))
  })
})

describe('a set whose member holds a key its Schema does not declare', () => {
  const one = (): ReadonlySet<Row> => new Set([{ id: 1 }, more])
  const other = (): ReadonlySet<Row> => new Set([{ more: 1, id: 2 }, { id: 1 }])
  const without = (): ReadonlySet<Row> => new Set([{ id: 1 }, { id: 2 }])

  it('is read by every reader of the platform’s lists', () => {
    const Held = Schema.Struct({ a: Rows, b: Rows })
    const held = Path.forSchema(Held)
    const equal = Eq.is(held.a, held.b)
    expect(Expr.evaluate(equal, { a: one(), b: other() })).toBe(true)
    // A key the row does not declare is no part of the value a term reads.
    expect(Expr.evaluate(equal, { a: one(), b: without() })).toBe(true)
    expect(sameLive(one(), other())).toBe(true)
    expect(sameLive(one(), without())).toBe(false)
    expect(sameStored(one(), other())).toBe(true)
    expect(sameStored(one(), without())).toBe(false)
    expect(admits(checkOf(Rows), one())).toBe(true)
    expect(plainHeld(one())).toEqual([{ id: 1 }, { id: 2, more: 1 }])
    expect(Lowered.is(one(), other(), Lowered.sets)).toBe(true)
    expect(Lowered.is(one(), without(), Lowered.sets)).toBe(false)
  })
})

describe('a list the platform made', () => {
  it('has no method of an array, and its type says so', () => {
    for (const list of [setItems(new Set([1])), scratch<number>()]) {
      // @ts-expect-error a list of the platform's is no array of ours
      expect(list.slice).toBeUndefined()
      // @ts-expect-error nor is it taken for one
      const taken: ReadonlyArray<unknown> = list
      expect(listOf(taken).slice()).toEqual([...list])
    }
  })
})

it('stores rows by position even when an array supplies another iterator', () => {
  const rows = [1, 2, 1]
  Object.defineProperty(rows, Symbol.iterator, { value: () => [3].values() })
  const plan = Option.getOrThrow(writePlanOf(Sets.of(Schema.Int).ast, []))
  expect(plan.writeHolds.hold(rows, NothingStood)).toEqual(new Set([1, 2]))
})
