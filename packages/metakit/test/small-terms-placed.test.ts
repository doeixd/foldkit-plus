/**
 * What the small terms leave out (`support/smallTerms.ts`): a read of the whole that names no Schema
 * is refused under a place a Schema reads otherwise, and the families then draw no term over it. The
 * sweeps that ask those families see nothing of that, so how much is dropped is held here.
 */
import { expect, it } from 'vitest'
import { readFormFamilies } from './support/smallTerms.js'

/** The families of `size` that lost their read of the whole of a place. */
const without = (size: number): ReadonlyArray<string> =>
  readFormFamilies(size, 1)
    .filter(({ terms }) => !terms.some(({ label }) => /^placed [ap]$/.test(label)))
    .map(({ label }) => label)

it('drops the read of a whole place only where its Schema reads it otherwise', () => {
  expect(without(2)).toEqual([
    '{ a: Unknown }',
    '{ a: optionalKey(Unknown) }',
    '{ a: optional(Unknown) }',
    '{ a: NullOr(Unknown) }',
    '{ a: UndefinedOr(Unknown) }',
    '{ a: Option(Unknown) }',
    '{ a: Struct({ b?: Int }) }',
    '{ a: Keyed({ k: String }) }',
    '{ p: Struct({ a: Int }) }',
    '{ p: Struct({ a: String }) }',
    '{ p: Struct({ a: Unknown }) }',
    '{ p: { u: Option(Int) | Some record } }',
    '{ p: { u: Option(Int) | Unknown } }',
    '{ p: { u: { v: Option(Int) } | { v: Some record } } }',
  ])
})

it('drops no more of the scope the sweeps ask than it did', () => {
  expect([without(3).length, readFormFamilies(3, 1).length]).toEqual([67, 105])
})
