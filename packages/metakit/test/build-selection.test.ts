import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Build from '../src/build.js'

describe('Build.selectionOf', () => {
  it('matches each occurrence once, by source identity before opening', () => {
    const row = { x: 1 }
    const before = [{ x: 1 }, row, row, NaN, 0, -0]
    const kept = [row, row, NaN, -0]
    const result = Option.getOrThrow(Build.selectionOf(before, kept))
    expect(result.map(r => r.index)).toEqual([1, 2, 3, 5])
    kept[0] = 3
    expect(result[0]!.read()).toBe(row)
    expect(result[3]!.read()).toBe(-0)
    expect(Build.selectionOf([row], [row, row])).toEqual(Option.none())
    expect(Build.selectionOf(before, [NaN, row])).toEqual(Option.none())
    expect(Build.selectionOf(before, [{ x: 1 }])).toEqual(Option.none())
    expect(Build.selectionOf(before, [])).toEqual(Option.some([]))
  })

  it('reads a selected tuple at its surviving positions', () => {
    const tuple = Schema.Tuple([Schema.Option(Schema.Number), Schema.Number])
    const row = Option.some(4)
    const selected = Build.readBy(tuple.ast, [row, 2])
    const result = Option.getOrThrow(Build.selectionOf([0, row, 2], selected))
    expect(result.map(r => r.index)).toEqual([1, 2])
    expect(result.map(r => Build.openedFor(r.read()))).toStrictEqual([4, 2])
  })

  it('snapshots a shared list once without fetching caller properties', () => {
    let reads = 0
    const rows = new Proxy([1], {
      get() {
        throw new Error('unexpected get')
      },
      getOwnPropertyDescriptor(target, key) {
        if (key === '0') reads++
        return Reflect.getOwnPropertyDescriptor(target, key)
      },
    })
    const result = Option.getOrThrow(Build.selectionOf(rows, rows))
    expect(result[0]!.read()).toBe(1)
    expect(reads).toBe(1)
  })

  it('refuses malformed lists on either side without invoking a getter or leaking a trap', () => {
    let calls = 0
    const getter = Object.defineProperty([1], '0', {
      get() {
        calls++
        return 1
      },
    })
    const trapped = new Proxy([1], {
      ownKeys() {
        throw new Error('trap')
      },
    })
    class Derived extends Array<number> {}
    for (const rows of [
      getter,
      trapped,
      new Array<unknown>(1),
      Object.assign([1], { extra: true }),
      Derived.of(1),
    ]) {
      expect(Build.selectionOf(rows, [])).toEqual(Option.none())
      expect(Build.selectionOf([1, undefined], rows)).toEqual(Option.none())
    }
    expect(calls).toBe(0)
    expect(Build.selectionOf([], {})).toEqual(Option.none())
    // @ts-expect-error The source must be a list even when no rows survived.
    expect(Build.selectionOf({}, [])).toEqual(Option.none())
  })
})

it('Build.openedFor hands the original reading to a receiver only when storage cannot pass through', () => {
  const Row = Schema.Struct({ n: Schema.Option(Schema.Number) })
  const Into = Schema.Struct({ n: Schema.UndefinedOr(Schema.Number) })
  const row = { n: Option.some(3) }
  const reading = Build.readBy(Row.ast, row)
  const seen: unknown[] = []
  const receive = (value: unknown) => {
    seen.push(value)
    return undefined
  }
  expect(Build.openedFor(reading, Row.ast, receive)).toBe(row)
  expect(Build.openedFor(reading, undefined, receive)).toStrictEqual({ n: 3 })
  expect(seen).toHaveLength(0)
  expect(Build.openedFor(reading, Into.ast, receive)).toBeUndefined()
  expect(seen).toHaveLength(1)
  expect(seen[0]).toBe(reading)
  const more = Build.readBy(Row.ast, { ...row, hidden: 1 })
  expect(Build.openedFor(more, Row.ast, Build.openedFor)).toStrictEqual({ n: 3 })
})
