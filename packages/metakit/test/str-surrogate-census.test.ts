/**
 * Row 296 (`#904`), Decision 4: dynamic `str.*` surrogate census.
 *
 * Dynamically enumerates every `str.*` operator in `coreOps` (never a
 * hardcoded list), feeds valid surrogate pairs, lone high/low surrogates,
 * swapped surrogates, and their U+FFFD counterparts, and asserts:
 * 1. Every non-refusal string (or array-of-string) output is well-formed
 *    (contains zero lone surrogates).
 * 2. Every `str.*` operator is congruent across lone-surrogate vs U+FFFD
 *    inputs (and `str.concat` never forges a valid pair from two lone halves).
 * 3. Astral characters (`😀`, `𝄞`, `🚀`) stay intact and are never split.
 */
import { describe, expect, it } from 'vitest'
import { Node } from '@doeixd/metakit'
import { coreArity, coreOps } from '@doeixd/metakit/build'
import { holdsLoneSurrogate, wellFormed } from '../src/logicalDomain.js'

const strEntries = Object.entries(coreOps).filter(([id]) => id.startsWith('str.')) as ReadonlyArray<
  readonly [Node.CoreOpId, Node.Op]
>

const astralSamples: ReadonlyArray<string> = [
  'a😀b',
  '𝄞',
  '😀',
  '🚀x𝄞',
  '  😀  ',
  'AbC𝄞dEf',
  '',
  'plain',
]

const loneSurrogateSamples: ReadonlyArray<string> = [
  '\uD800',
  '\uDC00',
  '\uD83D',
  '\uDE00',
  'a\uD800b',
  'a\uDC00b',
  '\uDC00\uD800',
  '\uDE00\uD83D',
  '\uD800😀',
  '😀\uDC00',
  ' \uD800 ',
  'A\uD800z',
]

const allSamples: ReadonlyArray<string> = [
  ...astralSamples,
  ...loneSurrogateSamples,
  '\uFFFD',
  'a\uFFFDb',
]

const assertWellFormedOutput = (opId: string, args: ReadonlyArray<unknown>, out: unknown): void => {
  if (Node.isRefusal(out) || out === null) return
  if (typeof out === 'string') {
    expect(
      holdsLoneSurrogate(out),
      `${opId}(${JSON.stringify(args)}) returned ill-formed text`,
    ).toBe(false)
    return
  }
  if (Array.isArray(out)) {
    for (let i = 0; i < out.length; i++) {
      assertWellFormedOutput(`${opId}[${i}]`, args, out[i])
    }
  }
}

const argTuples = (
  arity: number,
  inputs: ReadonlyArray<string>,
): ReadonlyArray<ReadonlyArray<string>> => {
  if (arity <= 1) return inputs.map(x => [x])
  if (arity === 2) {
    const out: Array<ReadonlyArray<string>> = []
    for (const a of inputs) for (const b of inputs) out.push([a, b])
    return out
  }
  // Future 3+ arg str.* ops (e.g. replace, slice): test every sample in every slot against representative anchors.
  const anchors = ['a😀b', '𝄞', '\uD800', '\uDC00', '\uFFFD', '']
  const out: Array<ReadonlyArray<string>> = []
  for (const sample of inputs) {
    for (let slot = 0; slot < arity; slot++) {
      const args = Array.from({ length: arity }, (_, idx) =>
        idx === slot ? sample : anchors[idx % anchors.length]!,
      )
      out.push(args)
    }
  }
  return out
}

describe('str.* surrogate census (Row 296 Decision 4)', () => {
  it('dynamically discovers every str.* operator in coreOps', () => {
    expect(strEntries.length).toBeGreaterThanOrEqual(12)
    for (const [id, op] of strEntries) {
      expect(op.id).toBe(id)
    }
  })

  it.each(strEntries)(
    '%s always produces well-formed output and agrees on lone-surrogate ~ U+FFFD pairs',
    (id, op) => {
      const arity = coreArity[id]
      const tuples = argTuples(arity, allSamples)
      expect(tuples.length).toBeGreaterThan(0)
      for (const args of tuples) {
        const result = Node.apply(op, args)
        assertWellFormedOutput(id, args, result)

        // Congruence: replacing lone surrogates with U+FFFD in every argument yields the exact same result.
        const normalizedArgs = args.map(wellFormed)
        const normalizedResult = Node.apply(op, normalizedArgs)
        assertWellFormedOutput(id, normalizedArgs, normalizedResult)
        expect(result, `${id}(${JSON.stringify(args)}) vs normalized`).toEqual(normalizedResult)
      }
    },
  )

  it('str.concat never forges a valid surrogate pair from two lone surrogates', () => {
    const joined = Node.apply(coreOps['str.concat'], ['\uD83D', '\uDE00'])
    expect(joined).toBe('\uFFFD\uFFFD')
    expect(holdsLoneSurrogate(joined as string)).toBe(false)
    expect(Node.apply(coreOps['str.concat'], ['a😀', '𝄞b'])).toBe('a😀𝄞b')
  })

  it('keeps astral code points intact across length, casing, trimming, matching, and order', () => {
    expect(Node.apply(coreOps['str.len'], ['a😀b'])).toBe(3)
    expect(Node.apply(coreOps['str.len'], ['𝄞'])).toBe(1)
    expect(Node.apply(coreOps['str.len'], ['\uD800'])).toBe(1)
    expect(Node.apply(coreOps['str.lowerAscii'], ['A😀Z'])).toBe('a😀z')
    expect(Node.apply(coreOps['str.upperAscii'], ['a𝄞z'])).toBe('A𝄞Z')
    expect(Node.apply(coreOps['str.trim'], [' \t😀𝄞\r\n '])).toBe('😀𝄞')
    expect(Node.apply(coreOps['str.startsWith'], ['😀x', '\uD83D'])).toBe(false)
    expect(Node.apply(coreOps['str.endsWith'], ['x😀', '\uDE00'])).toBe(false)
    expect(Node.apply(coreOps['str.contains'], ['a😀b', '\uD83D'])).toBe(false)
    expect(Node.apply(coreOps['str.contains'], ['a😀b', '\uDE00'])).toBe(false)
    expect(Node.apply(coreOps['str.contains'], ['a😀b', '😀'])).toBe(true)
    // U+E000 (57344) < U+1F600 (128512) by Unicode code point, opposite of UTF-16 code unit order
    expect(Node.apply(coreOps['str.lt'], ['\uE000', '😀'])).toBe(true)
    expect(Node.apply(coreOps['str.gt'], ['😀', '\uE000'])).toBe(true)
  })
})
