import { Equal, Hash, Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Node } from '@doeixd/metakit'
import * as Keyed from '@doeixd/metakit/keyed'

const Row = Schema.Struct({ id: Schema.String, n: Schema.Number })
type Row = typeof Row.Type
const Rows = Arr.keyed(Row, each => each.id)
type List = Keyed.Keyed<Row, 'id'>

/** A seeded generator, so a failing walk is the same walk when run again. */
const prng = (seed: number) => {
  let state = seed >>> 0
  return (below: number): number => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0
    state = (state ^ (state >>> 13)) >>> 0
    return state % below
  }
}

const unwrap = (value: List | Node.Refusal): List => {
  if (Node.isRefusal(value)) throw value
  return value
}

/** The array a step of the walk should leave, beside the Keyed list it leaves. */
type Step = (
  model: ReadonlyArray<Row>,
  list: List,
  draw: (below: number) => number,
) => {
  readonly model: ReadonlyArray<Row>
  readonly list: List | Node.Refusal
  readonly refused?: boolean
}

const fresh = (draw: (below: number) => number): Row => ({ id: `k${draw(400)}`, n: draw(1000) })

const steps: ReadonlyArray<readonly [string, Step]> = [
  [
    'append',
    (model, list, draw) => {
      const row = fresh(draw)
      const held = model.some(each => each.id === row.id)
      return { model: held ? model : [...model, row], list: list.append(row), refused: held }
    },
  ],
  [
    'remove',
    (model, list, draw) => {
      const id = model.length > 0 && draw(4) > 0 ? model[draw(model.length)]!.id : `k${draw(400)}`
      return { model: model.filter(each => each.id !== id), list: list.remove(id) }
    },
  ],
  [
    'replace',
    (model, list, draw) => {
      if (model.length === 0) return { model, list }
      const at = draw(model.length)
      const id = model[at]!.id
      // Sometimes a new key, sometimes one another row holds.
      const to = draw(3) === 0 ? `k${draw(400)}` : id
      const clash = to !== id && model.some(each => each.id === to)
      const row = { id: to, n: draw(1000) }
      return {
        model: clash ? model : model.map((each, i) => (i === at ? row : each)),
        list: list.replace(id, row),
        refused: clash,
      }
    },
  ],
  [
    'setAt',
    (model, list, draw) => {
      if (model.length === 0) return { model, list }
      const at = draw(model.length)
      const row = draw(2) === 0 ? { ...model[at]!, n: draw(1000) } : fresh(draw)
      const clash = model.some((each, i) => i !== at && each.id === row.id)
      return {
        model: clash ? model : model.map((each, i) => (i === at ? row : each)),
        list: list.setAt(at, row),
        refused: clash,
      }
    },
  ],
  [
    'move',
    (model, list, draw) => {
      if (model.length === 0) return { model, list }
      const from = draw(model.length)
      // Mostly to one place, which numbers order keys again; sometimes anywhere, past the ends too.
      const to = draw(3) === 0 ? draw(model.length + 4) - 2 : model.length >> 1
      const row = model[from]!
      const rest = model.filter((_, i) => i !== from)
      const target = Math.max(0, Math.min(rest.length, to))
      return {
        model: [...rest.slice(0, target), row, ...rest.slice(target)],
        list: list.move(row.id, to),
      }
    },
  ],
]

const agree = (model: ReadonlyArray<Row>, list: List): void => {
  expect(Keyed.toArray(list)).toEqual(model)
  expect(list.size).toBe(model.length)
  for (const [index, row] of model.entries()) {
    expect(Option.getOrUndefined(list.at(index))).toBe(row)
    expect(Option.getOrUndefined(list.get(row.id))).toBe(row)
    expect(Option.getOrUndefined(list.indexOf(row.id))).toBe(index)
  }
  expect(Option.isNone(list.at(model.length))).toBe(true)
  expect(Option.isNone(list.get('absent'))).toBe(true)
}

describe('Keyed', () => {
  it.each([1, 2, 3, 4, 5, 6, 7, 8])(
    'agrees with the array it holds over a seeded walk of writes (seed %i)',
    seed => {
      const draw = prng(seed)
      let model: ReadonlyArray<Row> = []
      let list: List = Keyed.empty(Rows)
      const taken = new Map<string, number>()
      const refused = new Map<string, number>()
      for (let i = 0; i < 1500; i++) {
        const [name, step] = steps[draw(steps.length)]!
        const next = step(model, list, draw)
        expect(Node.isRefusal(next.list), `${name} at step ${i}`).toBe(next.refused === true)
        const counts = next.refused === true ? refused : taken
        counts.set(name, (counts.get(name) ?? 0) + 1)
        if (Node.isRefusal(next.list)) {
          expect(next.list.reason).toBe('duplicate-key')
          continue
        }
        // A write that changes nothing returns the list it was given.
        if (next.model === model) expect(next.list).toBe(list)
        model = next.model
        list = next.list
        if (i % 50 === 0) agree(model, list)
      }
      agree(model, list)
      // Each kind of write was taken often, and each that may meet a held key was refused for it.
      for (const [name] of steps)
        expect(taken.get(name) ?? 0, `${name} taken`).toBeGreaterThanOrEqual(240)
      for (const name of ['append', 'replace', 'setAt'])
        expect(refused.get(name) ?? 0, `${name} refused`).toBeGreaterThanOrEqual(3)
      // Another history to the same rows: equal, and hashed alike.
      const rebuilt = Keyed.make(Rows, model)
      expect(Equal.equals(rebuilt, list)).toBe(true)
      expect(Hash.hash(rebuilt)).toBe(Hash.hash(list))
    },
  )

  it('keeps its order through a thousand insertions at one place', () => {
    let list = Keyed.make(
      Rows,
      Array.from({ length: 200 }, (_, i) => ({ id: `r${i}`, n: i })),
    )
    let model = Keyed.toArray(list)
    for (let i = 0; i < 1000; i++) {
      const row = { id: `x${i}`, n: -i }
      list = unwrap(unwrap(list.append(row)).move(row.id, 100))
      model = [...model.slice(0, 100), row, ...model.slice(100)]
    }
    agree(model, list)
  })

  it('is unequal where the order differs, and equal to no array', () => {
    const a = Keyed.make(Rows, [
      { id: 'a', n: 1 },
      { id: 'b', n: 2 },
    ])
    const b = Keyed.make(Rows, [
      { id: 'b', n: 2 },
      { id: 'a', n: 1 },
    ])
    expect(Equal.equals(a, b)).toBe(false)
    expect(Equal.equals(a, Keyed.toArray(a))).toBe(false)
    expect(Equal.equals(a, a.move('b', 0).move('a', 0))).toBe(true)
  })

  it('refuses a key no row may hold, and a row that is no record', () => {
    const list = Keyed.empty(Rows)
    const nul = list.append({ id: 'a\u0000b', n: 1 })
    expect(Node.isRefusal(nul) && nul.reason).toBe('unportable')
    const notARow = list.append(3)
    expect(Node.isRefusal(notARow) && notARow.reason).toBe('ill-typed')
    expect(Option.isNone(list.keyOf(null))).toBe(true)
    expect(Option.isNone(list.keyOf(Number.NaN))).toBe(true)
    expect(list.keyOf('\uD800')).toEqual(Option.some('�'))
    expect(list.keyOf(-0)).toEqual(Option.some(0))
  })
})
