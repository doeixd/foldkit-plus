/**
 * The one answer to whether text is portable (`src/portable.ts`, #899), which
 * evaluation, the lowered runtime, the checker, SQL and the Schema filters all
 * read. Held against what a store does to the text, UTF-8 out and back (a
 * driver's own round trip, which writes each lone surrogate as U+FFFD), over
 * every text of up to three code units drawn from the units that matter: a
 * NUL, each end of both surrogate ranges, U+FFFD and a plain letter.
 */
import { describe, expect, it } from 'vitest'
import * as Lowered from '../src/loweredRefusal.js'
import * as Node from '../src/nodeOps.js'
import { hasNul, holdsLoneSurrogate, wellFormed } from '../src/portable.js'

const units = ['a', '\u0000', '\uD800', '\uDBFF', '\uDC00', '\uDFFF', '�']

const texts: ReadonlyArray<string> = (() => {
  const out = ['']
  let last = ['']
  for (let length = 1; length <= 3; length++) {
    last = last.flatMap(prefix => units.map(unit => prefix + unit))
    out.push(...last)
  }
  return out
})()

const stored = (text: string): string => new TextDecoder().decode(new TextEncoder().encode(text))

describe('portable text', () => {
  it('draws every text of up to three units, lone surrogates and NULs among them', () => {
    expect(texts.length).toBe(1 + 7 + 49 + 343)
    expect(texts.filter(text => stored(text) !== text).length).toBeGreaterThan(100)
    expect(texts.filter(text => text.includes('\u0000')).length).toBeGreaterThan(100)
  })

  it.each([
    ['hasNul', (text: string) => hasNul(text), (text: string) => text.includes('\u0000')],
    [
      'holdsLoneSurrogate',
      (text: string) => holdsLoneSurrogate(text),
      (text: string) => stored(text) !== text,
    ],
    ['wellFormed', (text: string) => wellFormed(text), stored],
  ] as const)('%s gives the store’s answer on every text', (_, answer, platform) => {
    expect(texts.filter(text => answer(text) !== platform(text))).toEqual([])
  })

  it('gives back text holding no lone surrogate as it is', () => {
    const paired = 'a𐀀'
    expect(wellFormed(paired)).toBe(paired)
  })

  it('has evaluation and the lowered runtime refuse a NUL and a NaN in one set of words', () => {
    expect(Lowered.unportable('x').detail).toBe(Node.unportable('x').detail)
    expect(Lowered.unordered('x').detail).toBe(Node.unordered('x').detail)
    expect(Node.wellFormed).toBe(wellFormed)
  })
})
