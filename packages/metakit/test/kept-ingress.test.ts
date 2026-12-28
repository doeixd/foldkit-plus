/** #986. A copier selected for a flat Schema owes the walk's answer even on rows outside it. */
import { Schema } from 'effect'
import { expect, it } from 'vitest'
import { copying, isStop } from '../src/copyWalk.js'
import { enteringRow } from '../src/keptIngress.js'
import { isRefusal } from '../src/node.js'
import { copyUnder } from '../src/stateCopyForms.js'
import { drawBelow } from './support/keys.js'

const Row = Schema.Struct({
  id: Schema.Int,
  name: Schema.String,
  n: Schema.Number,
  tags: Schema.Array(Schema.String),
})
const enter = enteringRow(Row.ast)
const walk = (row: object) => copyUnder(Row.ast, row, undefined, copying())
const drawRow = (draw: (bound: number) => number) => {
  const text = () => ['', 'tea', '\u0000', '\ud800', '雪', '7'][draw(6)]!
  const tags = Array.from({ length: draw(6) }, text)
  const id = draw(256)
  const name = text()
  const n = [-0, 0, -1, 1.5, 1e12][draw(5)]!
  return draw(2) === 0 ? { id, name, n, tags } : { tags, n, id, name }
}

type Row = ReturnType<typeof drawRow>

const check = (row: object) => {
  const expected = walk(row)
  const copy = enter(row)
  if (isStop(expected)) {
    expect(isRefusal(copy)).toBe(true)
    expect(copy).toMatchObject({ reason: 'unsupported', at: 'row' })
    if (expected.kind !== undefined) expect(copy).toMatchObject({ detail: expected.kind })
    return
  }
  expect(copy).not.toBe(row)
  expect(copy).toStrictEqual(expected)
  expect(Object.getPrototypeOf(copy)).toBe(Object.getPrototypeOf(row))
  expect(Reflect.ownKeys(copy)).toStrictEqual(Reflect.ownKeys(row))
  expect(enter(copy)).toBe(copy)
}

const mark = Symbol('extra')
const cases: ReadonlyArray<readonly [string, (row: Row, get: () => never) => object]> = [
  ['plain', row => row],
  ['symbol', row => ({ ...row, [mark]: row.name })],
  ['undeclared field', row => ({ ...row, ['__proto__']: row.n })],
  ['hidden field', row => Object.defineProperty(row, 'name', { enumerable: false })],
  ['accessor', (row, get) => Object.defineProperty(row, 'name', { get, enumerable: true })],
  ['no prototype', row => Object.setPrototypeOf(row, null)],
  ['other prototype', row => Object.setPrototypeOf(row, {})],
  ['hole', row => ({ ...row, tags: new Array(row.tags.length + 1) })],
  ['extra list key', row => ({ ...row, tags: Object.assign(row.tags, { extra: 1 }) })],
  [
    'list accessor',
    (row, get) => ({ ...row, tags: Object.defineProperty(row.tags, 0, { get, enumerable: true }) }),
  ],
  ['list of records', row => ({ ...row, tags: [{ name: row.name }] })],
  ['other list prototype', row => ({ ...row, tags: Object.setPrototypeOf(row.tags, {}) })],
]

it.each(cases)('copies or refuses a fresh row like the walk, %s', (_, change) => {
  const draw = drawBelow(986)
  let reads = 0
  const get = (): never => {
    reads++
    throw new Error('ran an accessor')
  }
  for (let i = 0; i < 24; i++) check(change(drawRow(draw), get))
  expect(reads).toBe(0)
})

it('does not read an inherited value from an accessor descriptor', () => {
  let reads = 0
  const row = Object.defineProperty(drawRow(drawBelow(986)), 'name', {
    enumerable: true,
    get: () => ++reads,
  })
  const previous = Object.getOwnPropertyDescriptor(Object.prototype, 'value')
  Object.defineProperty(Object.prototype, 'value', { configurable: true, value: 'inherited' })
  let copy: unknown
  try {
    copy = enter(row)
  } finally {
    Reflect.deleteProperty(Object.prototype, 'value')
    if (previous !== undefined) Object.defineProperty(Object.prototype, 'value', previous)
  }
  expect(isRefusal(copy)).toBe(true)
  expect(reads).toBe(0)
})

it('detaches both references to a caller list and keeps a list it already owns', () => {
  const Pair = Schema.Struct({ left: Row.fields.tags, right: Row.fields.tags })
  const take = enteringRow(Pair.ast)
  const tags = ['before']
  const row = { left: tags, right: tags }
  const expected = copyUnder(Pair.ast, row, undefined, copying())
  const copy = take(row)
  tags[0] = 'after'
  expect(copy).toStrictEqual(expected)
  expect(copy.left).toBe(copy.right)
  expect(copy.left[0]).toBe('before')
  expect(Object.isFrozen(copy.left)).toBe(true)
  const next = take({ left: copy.left, right: tags })
  expect(next.left).toBe(copy.left)
  expect(next.right).toEqual(['after'])
})

it.each(['accessor', 'throw'])('does not retry a descriptor after a first %s', failure => {
  const run = (copy: (row: Row) => unknown) => {
    let reads = 0
    const result = copy(
      new Proxy(drawRow(drawBelow(986)), {
        getOwnPropertyDescriptor(target, key) {
          if (key === 'name' && ++reads === 1) {
            if (failure === 'throw') throw new Error('unreadable')
            return { configurable: true, enumerable: true, get: () => 'hidden' }
          }
          return Reflect.getOwnPropertyDescriptor(target, key)
        },
      }),
    )
    return { reads, refused: isStop(result) || isRefusal(result) }
  }
  const expected = run(walk)
  expect(expected).toStrictEqual({ reads: 1, refused: true })
  expect(run(enter)).toStrictEqual(expected)
})

it('does not reread a scalar when a nested date needs the full walk', () => {
  const Event = Schema.Struct({ name: Schema.String, dates: Schema.Array(Schema.Date) })
  const date = new Date(7)
  let reads = 0
  const row = new Proxy(
    { name: 'first', dates: [date] },
    {
      getOwnPropertyDescriptor(target, key) {
        const part = Reflect.getOwnPropertyDescriptor(target, key)
        if (key === 'name' && ++reads > 1) return { ...part, value: 'again' }
        return part
      },
    },
  )
  const copy = enteringRow(Event.ast)(row)
  date.setTime(8)
  expect(copy).toStrictEqual({ name: 'first', dates: [new Date(7)] })
  expect(reads).toBe(1)
})

it('reads a shared list once per entry even under different declarations', () => {
  const Pair = Schema.Struct({ left: Row.fields.tags, right: Schema.Array(Schema.Unknown) })
  const take = enteringRow(Pair.ast)
  let reads = 0
  const source = ['before']
  const tags = new Proxy(source, {
    getOwnPropertyDescriptor(target, key) {
      if (key === '0') reads++
      return Reflect.getOwnPropertyDescriptor(target, key)
    },
  })
  const row = { left: tags, right: tags }
  const first = take(row)
  source[0] = 'after'
  const second = take(row)
  expect(reads).toBe(2)
  expect(first.left).toBe(first.right)
  expect(first.left).toStrictEqual(['before'])
  expect(second.right).toStrictEqual(['after'])
})
