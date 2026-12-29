import { Option, Result, Schema } from 'effect'
import { expect, it, vi } from 'vitest'
import { checkOf } from '../src/checkOf.js'
import { choosing } from '../src/loweredChoice.js'
import { directMember } from '../src/loweredMember.js'
import { copiedRoot } from '../src/loweredWritten.js'
import { placeGuideDataOf } from '../src/placeGuideData.js'
import { portableCheck } from '../src/valueCheck.js'

const scans = vi.hoisted(() => new WeakMap<object, number>())
vi.mock('../src/platform.js', async original => {
  const platform = await original<typeof import('../src/platform.js')>()
  return {
    ...platform,
    ownKeys: (value: object) => {
      const count = scans.get(value)
      if (count !== undefined) scans.set(value, count + 1)
      return platform.ownKeys(value)
    },
  }
})

const copy = (row: object) => {
  const result = copiedRoot({ _tag: 'Anything' }, row)
  if (!result.ok || typeof result.state !== 'object' || result.state === null)
    throw Error('expected a copied row')
  return result.state
}
const first = Schema.Struct({ id: Schema.Int, a: Schema.Int })
const second = Schema.Struct({ id: Schema.Int, b: Schema.optionalKey(Schema.Option(Schema.Int)) })
const guide = (left: Schema.Top, right: Schema.Top) =>
  Result.getOrThrow(placeGuideDataOf(Schema.Union([left, right]).ast))
const select = (left: Schema.Top, right: Schema.Top) => {
  const choose = directMember(guide(left, right))
  if (!choose) throw Error('expected a flat choice')
  return choose
}

it('the page scans a row once across a read and a compatible write', () => {
  const read = select(first, second)
  const store = choosing({
    place: guide(first, second),
    checks: [first, second].map(member => Option.getOrThrow(portableCheck(checkOf(member)))),
  })
  for (const [input, index] of [
    [{ id: 1, a: 2 }, 0],
    [{ id: 2 }, 1],
    [{ id: 3, b: { _tag: 'Some', value: 4 } }, 1],
  ] as const) {
    const row = copy(input)
    scans.set(row, 0)
    expect(read(row)).toBe(index)
    expect(store(row, at => at)).toBe(index)
    expect(scans.get(row)).toBe(1)
    expect(select(second, first)(row)).toBe(1 - index)
  }
})

it('a different layout can introduce a tie or require a missing field', () => {
  const row = copy({ id: 1 })
  expect(select(first, second)(row)).toBe(1)
  const also = Schema.Struct({ id: Schema.Int, a: Schema.optionalKey(Schema.Int) })
  expect(select(also, second)(row)).toBe(-1)
  const required = Schema.Struct({ id: Schema.Int, b: Schema.Option(Schema.Int) })
  expect(select(first, required)(row)).toBe(-1)
})

it('a renamed field or a newly competing Option invalidates the selected index', () => {
  const input = { id: 1, b: { _tag: 'Some', value: 1 } }
  const row = copy(input)
  expect(select(first, second)(row)).toBe(1)
  const renamed = Schema.Struct({
    id: Schema.Int,
    c: Schema.optionalKey(Schema.Option(Schema.Int)),
  })
  expect(select(first, renamed)(row)).toBe(-1)

  // The scalar layout has a unique full member but cannot admit this value.
  // Reading b as an Option would admit it, except that the other arm competes.
  const other = Schema.Struct({ id: Schema.Int, a: Schema.optionalKey(Schema.Int) })
  const scalar = Schema.Struct({ id: Schema.Int, b: Schema.optionalKey(Schema.Int) })
  const contested = copy(input)
  expect(select(other, scalar)(contested)).toBe(-1)
  expect(select(other, second)(contested)).toBe(-1)
})

it('a field added to the prototype after the read still requires the ordinary choice', () => {
  const key = 'newInheritedField'
  const other = Schema.Struct({ id: Schema.Int, [key]: Schema.Int })
  const row = copy({ id: 1, a: 2 })
  const choose = select(first, other)
  expect(choose(row)).toBe(0)
  expect(Object.getPrototypeOf(row)).toBe(Object.prototype)
  try {
    Object.defineProperty(Object.prototype, key, {
      configurable: true,
      get: () => {
        throw Error('getter ran')
      },
    })
    expect(choose(row)).toBe(-1)
  } finally {
    Reflect.deleteProperty(Object.prototype, key)
  }
})
