/**
 * No test draws from the low bits of a linear congruential generator. The
 * lowest bit of its state alternates, the lowest two repeat every four draws,
 * and so on, so `state % 2` picks each side in turn and a test that draws two
 * things per case draws the same one each time: a seeded search of forty cases
 * compared forty refusals and no value. `drawBelow` (`support/keys.ts`) scales
 * the whole number instead. A generator that takes the high bits, or mixes its
 * state, is not found here.
 * `pnpm mutate packages/metakit/test/seeded-draws-census.mutations.ts`.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const testDir = new URL('./', import.meta.url)

/**
 * A state multiplied by a constant with a constant added, then taken whole: by
 * a `return state`, a `return state % n`, or a `%` on the same line.
 */
const lowBits =
  /(\w+) = \(*(?:Math\.imul\((?:\1, [\d_]+|[\d_]+, \1)\)|\1 \* [\d_]+) \+ [\d_]+(?:\)[^\n]*\) %|[^\n]*\n\s*return \1(?: %|;?\n))/g

const found = (text: string): ReadonlyArray<number> =>
  Array.from(text.matchAll(lowBits), match => text.slice(0, match.index).split('\n').length)

const imul = 'seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0'
const times = 'seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31'

it.each([
  ['a remainder of the state', [imul, '  return seed % max'], [1]],
  ['a remainder of a state held in a double', ['let a', times, 'return seed % max'], [2]],
  ['the state itself, for the caller to take a remainder of', [times, 'return seed', ''], [1]],
  [
    'the constant written first',
    [imul.replace('seed, 1664525', '1664525, seed'), 'return seed % 2'],
    [1],
  ],
  ['a remainder on one line', [`const turns = () => (${times})${' % 6'}`], [1]],
  ['the high bits', [imul, 'return (seed >>> 16) % max'], []],
  ['the whole number, scaled', [imul, 'return Math.floor((seed / 2 ** 32) * max)'], []],
] as const)('finds a draw by its low bits, and only that: %s', (_name, lines, at) => {
  expect(found(lines.join('\n'))).toEqual(at)
})

it('no test takes the low bits of such a state', () => {
  const files = readdirSync(testDir, { recursive: true, encoding: 'utf8' }).filter(file =>
    file.endsWith('.ts'),
  )
  expect(files.length).toBeGreaterThan(500)
  expect(
    files.flatMap(file =>
      found(readFileSync(new URL(file.replaceAll('\\', '/'), testDir), 'utf8')).map(
        line => `${file}:${line}`,
      ),
    ),
    'draw with drawBelow (support/keys.ts)',
  ).toEqual([])
})
