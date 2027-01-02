/**
 * A write stores a value it moved as it was held only where a term reads every
 * part of it as it is held. What is remembered of a value is remembered only
 * of one nothing can change: a list its owner can still write to is looked at
 * each time.
 *
 * `pnpm mutate packages/metakit/test/carried-as-held.mutations.ts`.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Transition } from '@doeixd/metakit'
import { shapeOnce } from '../src/copyWalk.js'
import { made, readsAsHeld } from '../src/stateCopyMarks.js'
import { drawPlaces } from './support/drawnPlaces.js'
import { expectedLogical, isLogicalValue, oracleEqual } from './support/logicalOracle.js'
import { HOLDERS } from '../src/heldText.js'
import { readWhole } from '../src/readBySchema.js'

it('a shared list still owes the read of its union members', () => {
  const list = Schema.Array(Schema.Union([Schema.Option(Schema.Boolean), Schema.Unknown]))
  const move = Transition.make({
    state: Schema.Struct({ x: list, y: list }),
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.x, state.y)],
  })
  const y = [{}]
  for (const x of [[], y]) {
    expect(Result.getFailure(Transition.step(move, { x, y }, {}))).toMatchObject({
      value: {
        why: {
          _tag: 'Evaluation',
          refusal: { detail: 'a union mixing Option with Unknown or Any' },
        },
      },
    })
  }
})

const lone = '\ud800'
const asHeld = (value: unknown): boolean => readsAsHeld(value, HOLDERS, shapeOnce())

const Rows = Schema.Struct({
  rows: Schema.Array(Schema.Struct({ s: Schema.String })),
  n: Schema.Int,
})
const stepped = (state: typeof Rows.Type) =>
  Result.getOrThrow(
    Transition.step(
      Transition.make({
        state: Rows,
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.set(state.n, 1)],
      }),
      state,
      {},
    ),
  ).state

it('stores the row given to a list edit with its Option intact', () => {
  const Row = Schema.Struct({ n: Schema.Option(Schema.Int) })
  const State = Schema.Struct({ rows: Schema.Array(Row) })
  const input = Schema.Struct({ row: Row })
  const replace = Transition.make({
    state: State,
    input,
    apply: ({ state, input }) => [Transition.set(state.rows, Arr.with(state.rows, 0, input.row))],
  })
  const start = { rows: [{ n: Option.none<number>() }] }
  const row = { n: Option.some(5) }
  const after = Result.getOrThrow(Transition.step(replace, start, { row })).state
  expect(after.rows).toStrictEqual([row])
})

describe('what is remembered of a value that was moved', () => {
  it('is nothing of a list its owner can still change', () => {
    const list = [{ s: 'a' }]
    expect(asHeld(list)).toBe(true)
    list.push({ s: lone })
    expect(asHeld(list)).toBe(false)
    list.pop()
    expect(asHeld(list)).toBe(true)
  })

  it('is nothing of a list its owner froze, whose rows can change', () => {
    const row = { s: 'a' }
    const list = Object.freeze([row])
    expect(asHeld(list)).toBe(true)
    row.s = lone
    expect(asHeld(list)).toBe(false)
  })

  it('is nothing of a set, which freezing does not close', () => {
    const set = Object.freeze(new Set(['a']))
    expect(asHeld(set)).toBe(true)
    set.add(lone)
    expect(asHeld(set)).toBe(false)
  })

  it('is not which member of a union takes it, while its owner can change it', () => {
    const Row = Schema.Union([
      Schema.Struct({ a: Schema.Int }),
      Schema.Struct({ b: Schema.Option(Schema.Int) }),
    ])
    const row: { a?: number; b?: Option.Option<number> } = { a: 1 }
    expect(readWhole(Row.ast, row)).toEqual({ a: 1 })
    delete row.a
    row.b = Option.some(2)
    expect(readWhole(Row.ast, row)).toEqual({ b: 2 })
  })

  it('is asked of the list a step gave, whose text no term reads as it is held', () => {
    const state = stepped({ rows: [{ s: lone }], n: 0 })
    expect(made.has(state.rows)).toBe(true)
    expect([asHeld(state.rows), asHeld(state.rows)]).toEqual([false, false])
    const clean = stepped({ rows: [{ s: 'a' }], n: 0 })
    expect([asHeld(clean.rows), asHeld(clean.rows)]).toEqual([true, true])
  })
})

it('a value moved to a place of the same Schema reads as it did', { timeout: 120_000 }, () => {
  const wrong: Array<string> = []
  let asked = 0
  let kept = 0
  for (const { name, schema, place, values } of drawPlaces(20261227, 1200)) {
    const State = Schema.Struct({ x: schema, y: schema })
    const made = Result.try(() =>
      Transition.make({
        state: State,
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.set(state.x, state.y)],
      }),
    )
    // A place no path is built to.
    if (Result.isFailure(made)) continue
    for (const y of values)
      for (const x of values.slice(0, 2)) {
        const want = expectedLogical(y, place)
        const ran = Transition.step(made.success, { x, y }, {})
        // What no term reads is refused by name.
        if (!want.ok || Result.isFailure(ran)) continue
        asked++
        const after = ran.success.state
        if (after.x === after.y) kept++
        const read = readWhole(schema.ast, after.x)
        if (
          !Schema.is(State)(after) ||
          (isLogicalValue(want.value) && !isLogicalValue(read)) ||
          !oracleEqual(read, want.value)
        )
          wrong.push(name)
      }
  }
  expect(wrong.sort((a, b) => a.length - b.length).slice(0, 5)).toEqual([])
  expect(asked).toBeGreaterThan(3000)
  // Most are moved and not made again, or this would say nothing of a moved value.
  expect(kept).toBeGreaterThan(asked / 2)
})
