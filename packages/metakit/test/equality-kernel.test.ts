/**
 * The shared equality kernel in evaluation and on a page (W12 item 67 phase 2,
 * #851): evaluation compares through `nodeText.same` after
 * `refusedForEquality`, the compiled and lowered readers through
 * `loweredBase.same` after `loweredScreen.equalityRefusal`. This differential
 * law holds the two screens and set readers together: over generated values, both refuse with
 * the same reason or both give the same boolean, each drawn shape counted.
 */
import { BigDecimal, Option } from 'effect'
import { describe, expect, it } from 'vitest'
import { same as kernelSame, refusedForEquality } from '../src/nodeText.js'
import { same as mirrorSame } from '../src/loweredBase.js'
import { equalityRefusal } from '../src/loweredScreen.js'
import { sets } from '../src/loweredSets.js'
import { seeded } from './support/holdLawCases.js'

class Point {
  constructor(readonly x: number) {}
}

/** Each shape the law draws, by name: a counted table, so none is drawn zero times. */
const shapes: ReadonlyArray<readonly [string, (pick: () => number) => unknown]> = [
  ['null', () => null],
  ['number', pick => [0, -0, 1, 2.5, NaN][Math.floor(pick() * 5)]],
  ['text', pick => ['a', '\uD800', '�', 'a\u0000'][Math.floor(pick() * 4)]],
  ['boolean', pick => pick() < 0.5],
  ['effect some', pick => Option.some(leaf(pick))],
  ['effect none', () => Option.none()],
  ['plain some', pick => ({ _tag: 'Some', value: leaf(pick) })],
  ['plain none', () => ({ _tag: 'None' })],
  ['list', pick => [leaf(pick), leaf(pick)]],
  ['set', pick => new Set([leaf(pick), leaf(pick)])],
  ['record', pick => ({ x: leaf(pick) })],
  ['record with a symbol key', pick => ({ x: leaf(pick), [Symbol.for('k')]: 1 })],
  ['date', pick => new Date(pick() < 0.5 ? 0 : 1000)],
  ['pattern', pick => (pick() < 0.5 ? /a/g : /a/i)],
  ['big decimal', pick => BigDecimal.fromNumberUnsafe(pick() < 0.5 ? 1 : 1.5)],
  ['map', pick => new Map([['a', leaf(pick)]])],
  ['typed array', () => new Uint8Array([1])],
  ['class instance', () => new Point(1)],
]

const leaf = (pick: () => number): unknown =>
  [1, 'a', '\uD800', '�', null, NaN, 'a\u0000'][Math.floor(pick() * 7)]

type Outcome = { readonly refused: string } | { readonly same: boolean }

const kernel = (a: unknown, b: unknown): Outcome => {
  const refused = refusedForEquality('eq.is', a) ?? refusedForEquality('eq.is', b)
  return refused !== undefined ? { refused: refused.reason } : { same: kernelSame(a, b) }
}

const mirror = (a: unknown, b: unknown): Outcome => {
  const refused = equalityRefusal('eq.is', a, sets) ?? equalityRefusal('eq.is', b, sets)
  return refused !== undefined ? { refused: refused.reason } : { same: mirrorSame(a, b, sets) }
}

describe('the equality kernel and its Effect-free mirror', () => {
  it('give one outcome on every generated pair (seed 20261219, 4,000 pairs)', () => {
    const pick = seeded(20261219)
    const drawn = new Map<string, number>()
    const parted: Array<string> = []
    for (let at = 0; at < 4000; at++) {
      const [leftName, left] = shapes[Math.floor(pick() * shapes.length)]!
      // Half the pairs compare a value with one of its own shape, so equal pairs are drawn too.
      const [rightName, right] =
        pick() < 0.5
          ? shapes.find(([name]) => name === leftName)!
          : shapes[Math.floor(pick() * shapes.length)]!
      const a = left(pick)
      const b = right(pick)
      for (const name of [leftName, rightName]) drawn.set(name, (drawn.get(name) ?? 0) + 1)
      const want = kernel(a, b)
      const got = mirror(a, b)
      if (JSON.stringify(want) !== JSON.stringify(got))
        parted.push(
          `${leftName} ~ ${rightName}: kernel ${JSON.stringify(want)}, mirror ${JSON.stringify(got)}`,
        )
    }
    expect(shapes.filter(([name]) => (drawn.get(name) ?? 0) === 0).map(([name]) => name)).toEqual(
      [],
    )
    expect(parted).toEqual([])
  })

  it.each<readonly [string, unknown, unknown, Outcome]>([
    [
      'text inside a plain some, made well formed',
      { _tag: 'Some', value: '\uD800' },
      { _tag: 'Some', value: '�' },
      { same: true },
    ],
    // A read opens each Option its Schema declares: one that is left was declared nowhere.
    ['an Effect some is refused', Option.some(1), Option.some(1), { refused: 'unsupported' }],
    ['an Effect none is refused', Option.none(), null, { refused: 'unsupported' }],
    ['a plain none is no null', { _tag: 'None' }, null, { same: false }],
    ['a set as its canonical list', new Set([2, 1]), [1, 2], { same: true }],
    ['a nested set', { rows: [new Set([2, 1])] }, { rows: [[1, 2]] }, { same: true }],
    ['dates by time', new Date(1000), new Date(1000), { same: true }],
    ['distinct dates', new Date(1000), new Date(0), { same: false }],
    ['patterns by text', /a/g, /a/g, { same: true }],
    ['distinct flags', /a/i, /a/g, { same: false }],
    ['a Map is refused', new Map(), new Map(), { refused: 'unsupported' }],
    ['a class instance is refused', new Point(1), { x: 1 }, { refused: 'unsupported' }],
    [
      'a NaN inside a plain some is refused',
      { _tag: 'Some', value: NaN },
      { _tag: 'Some', value: 1 },
      { refused: 'non-finite' },
    ],
    [
      'a big decimal by its own equality',
      BigDecimal.fromNumberUnsafe(1),
      BigDecimal.fromNumberUnsafe(1),
      { same: true },
    ],
  ])('%s, in both', (_, a, b, outcome) => {
    expect(kernel(a, b)).toEqual(outcome)
    expect(mirror(a, b)).toEqual(outcome)
  })

  it('a plain Option shape compares as a record even with attached rows', () => {
    const rows = Symbol()
    for (const record of [{ _tag: 'None' }, { _tag: 'Some', value: 1 }]) {
      const withRows = { ...record, [rows]: [2] }
      expect(kernel(record, withRows)).toEqual({ same: true })
      expect(mirror(record, withRows)).toEqual({ same: true })
    }
  })

  it('only genuine Options compare by their payload before screening', () => {
    for (const same of [kernelSame, mirrorSame]) {
      expect(same(Option.some(1), { _tag: 'Some', value: 1 })).toBe(false)
      expect(same(Option.none(), { _tag: 'None' })).toBe(false)
      expect(same(Option.some('\uD800'), Option.some('�'))).toBe(true)
      expect(same(Option.some(1), Option.some(2))).toBe(false)
    }
  })

  it('#867: a value that holds itself is refused by both screens, never walked again; a part shared twice is not', () => {
    const list: Array<unknown> = []
    list.push(list)
    const record: Record<string, unknown> = {}
    record['self'] = { _tag: 'Some', value: record }
    const shared = { n: 1 }
    for (const value of [list, [list], record, { a: [record] }]) {
      expect(refusedForEquality('eq.is', value)).toMatchObject({
        detail: 'a value that holds itself',
      })
      expect(equalityRefusal('eq.is', value)).toMatchObject({ detail: 'a value that holds itself' })
    }
    expect(refusedForEquality('eq.is', [shared, shared])).toBeUndefined()
    expect(equalityRefusal('eq.is', [shared, shared])).toBeUndefined()
    // An Option whose value is an accessor is refused unrun by both screens, wherever it is reached.
    const getter = Object.defineProperty(Option.some(1), 'value', { get: () => 1 })
    const accessor = { detail: 'an Option whose tag or value is an accessor, which no reader runs' }
    expect(refusedForEquality('eq.is', [getter])).toMatchObject(accessor)
    expect(equalityRefusal('eq.is', [getter])).toMatchObject(accessor)
  })
})
