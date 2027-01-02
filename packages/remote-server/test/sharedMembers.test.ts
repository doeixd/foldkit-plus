/**
 * Which names a stored value has, and what it is under each, as a Source and a
 * writer say it (`sharedMembers`).
 */
import { Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { memberNames, underEachName, type MemberHolds } from '../src/index.js'

describe('the names of a value', () => {
  it.each([
    [
      [
        ['a', 'b'],
        ['b', 'c'],
      ],
    ],
    [
      [
        ['b', 'c'],
        ['a', 'b'],
      ],
    ],
    [
      [
        ['a', 'b'],
        ['c', 'd'],
        ['b', 'd'],
      ],
    ],
    [[['a', 'b', 'c']]],
  ])('are joined where two lists have one in common: %j', shared => {
    const names = memberNames(shared)
    const all = [...new Set(shared.flat())].sort()
    for (const name of all) {
      expect([...names.all([name])].sort()).toEqual(all)
      expect([...names.others(name)].sort()).toEqual(all.filter(other => other !== name))
    }
  })

  it('are its own alone where no list says more', () => {
    const names = memberNames([['a', 'b']])
    expect(names.all(['c'])).toEqual(['c'])
    expect(names.others('c')).toEqual([])
  })
})

describe('a value under each of its names', () => {
  const holds =
    (field: Schema.Top) =>
    (member: string): MemberHolds =>
      member === 'user' ? { target: 'User' } : { field }
  const given = (field: Schema.Top, id: string) =>
    underEachName([['user', 'userId']], holds(field), 'key')({ user: `User:${id}` })['userId']

  it.each([
    ['a text field', Schema.String, '7', '7'],
    ['a number field', Schema.Number, '7', 7],
    ['a number field', Schema.Int, '-7', -7],
    // The field takes no such text, and the store holds it as it is.
    ['a field with a pattern', Schema.String.check(Schema.isPattern(/^u/)), 'x1', 'x1'],
    ['a field with a pattern', Schema.String.check(Schema.isPattern(/^u/)), '7', '7'],
    // No number is held as any of these.
    ['a number field', Schema.Number, 'x1', 'x1'],
    ['a number field', Schema.Number, '', ''],
    ['a number field', Schema.Number, '1e3', '1e3'],
    ['a number field', Schema.Number, 'NaN', 'NaN'],
    ['a number field', Schema.Number, 'Infinity', 'Infinity'],
    ['an integer field', Schema.Int, '1.5', '1.5'],
  ])('is a link’s id in %s as it stores it: %s %s', (_, field, id, stored) => {
    expect(given(field, id)).toBe(stored)
  })
})
