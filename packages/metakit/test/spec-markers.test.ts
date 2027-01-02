import { BigDecimal, DateTime, Duration, Option, Result } from 'effect'
import { expect, it } from 'vitest'
import { orderedMembers } from './spec/setOrder.js'

const examples = [
  {
    name: 'Option',
    record: { '~effect/Option': 1, _tag: 'Some', value: 1 },
    genuine: Option.some(1),
  },
  {
    name: 'BigDecimal',
    record: { '~effect/BigDecimal': 1, value: 1, scale: 0 },
    genuine: BigDecimal.fromStringUnsafe('1'),
  },
  {
    name: 'Duration',
    record: { '~effect/Duration': 1, value: { _tag: 'Millis', millis: 1 } },
    genuine: Duration.millis(1),
  },
  {
    name: 'DateTime',
    record: { '~effect/DateTime': 1, _tag: 'Utc', epochMilliseconds: 1 },
    genuine: DateTime.makeUnsafe(1),
  },
  {
    name: 'TimeZone',
    record: { '~effect/DateTime/TimeZone': 1, _tag: 'Offset', offset: 0 },
    genuine: DateTime.zoneMakeOffset(0),
  },
]

it.each(examples)(
  'orders records bearing the $name marker by all their fields',
  ({ record, genuine }) => {
    const first = { ...record, id: 1 }
    const second = { ...record, id: 2 }
    const members = Result.getOrThrow(orderedMembers([genuine, second, first, { ...first }]))
    expect(members).toHaveLength(3)
    expect(members[0]).toBe(first)
    expect(members[1]).toBe(second)
    expect(members[2]).toBe(genuine)
  },
)
