import { Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { holdWritten, readAt, readWhole } from './spec/held.js'

it('converts the entire result of a path without a Schema', () => {
  const row = { n: Option.some(Option.some(-0)), u: undefined, more: [Option.none()] }
  const source = { x: Option.some([row]) }
  expect(Result.getOrThrow(readAt(Option.none(), source, ['x']))).toStrictEqual([
    { n: 0, u: null, more: [null] },
  ])
  expect(readAt(Option.none(), { x: { bad: 1n } }, ['x'])).toEqual(Result.fail('no such value'))
})

it('a self-copy repairs declared zeros and preserves stored parts the Schema leaves open', () => {
  const place = [
    Schema.Struct({
      rows: Schema.Array(Schema.Option(Schema.Number)),
      spare: Schema.optionalKey(Schema.Number),
      extra: Schema.Unknown,
    }).ast,
  ]
  const original = { rows: [Option.some(-0)], extra: { n: -0, held: Option.some(1) } }
  const copy = (stored: unknown) => {
    const read = Result.getOrThrow(readWhole(place, stored))
    expect(read).toStrictEqual({ rows: [0], spare: null, extra: { n: 0, held: Option.some(1) } })
    return Option.getOrThrow(Result.getOrThrow(holdWritten(place, read, Option.some(stored))))
  }
  const repaired = copy(original)
  expect(repaired).toStrictEqual({ rows: [Option.some(0)], extra: original.extra })
  expect(repaired).not.toBe(original)
  expect(copy(repaired)).toBe(repaired)
})
