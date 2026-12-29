import { Effect, Option, Schema } from 'effect'
import { expect, it } from 'vitest'
import { directHeld, readsEveryRow } from '../src/directHeld.js'
import { entryOf } from '../src/logicalGuide.js'
import { directShape } from '../src/plainOption.js'
import { readGuideOf } from '../src/placeGuide.js'
import { seenBy } from '../src/placeSeen.js'

it('a shared choice still runs the destination declaration on a snapshot of the Option', () => {
  const First = Schema.Struct({ a: Schema.Number })
  const row = (option: Schema.Top) => Schema.Struct({ b: Schema.optionalKey(option) })
  const NumberOption = Schema.Option(Schema.Number)
  const rows = Schema.Array(Schema.Union([First, row(NumberOption)]))
  const source = entryOf(readGuideOf(rows.ast))
  const original = Option.some(42)
  const held = seenBy(directShape).copyOf(rows.ast, [{ b: original }])
  if (source === undefined || !Array.isArray(held)) throw Error('expected a held list')
  expect(readsEveryRow(source, held, directShape)).toBe(true)
  const value: unknown = held[0]
  if (typeof value !== 'object' || value === null) throw Error('expected a held row')

  const shown: Array<unknown> = []
  const Observed = Schema.declareConstructor<Option.Option<number>>()(
    [Schema.Number],
    () => input => {
      shown.push(input)
      return Effect.succeed(Option.some(42))
    },
    { ...NumberOption.ast.annotations },
  )
  const accepts = (option: Schema.Top) => {
    const direct = directHeld([First.ast, row(option).ast])
    if (direct === undefined) throw Error('expected a flat union')
    const answer = direct(value)
    expect(direct(value)).toBe(answer)
    return answer
  }
  expect(accepts(Observed)).toBe(true)
  expect(shown).toEqual([Option.some(42)])
  expect(shown[0]).not.toBe(original)
  expect(Object.isFrozen(shown[0])).toBe(true)
  expect(accepts(Schema.Option(Schema.String))).toBe(false)

  const observed = Schema.Array(Schema.Union([First, row(Observed)]))
  const guide = readGuideOf(observed.ast)
  const list = entryOf(guide)
  if (!list || typeof list.each !== 'number') throw Error('expected a list guide')
  const member = guide.guide[list.each]
  if (!member?.choose) throw Error('expected a choice')
  shown.length = 0
  expect(readsEveryRow(list, held, directShape)).toBe(true)
  expect(shown).toHaveLength(1)
  expect(member.choose(value, directShape)).toBe(member.cases?.[1]?.at)
  expect(shown).toHaveLength(1)
})
