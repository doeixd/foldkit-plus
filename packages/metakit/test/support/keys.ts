/**
 * Generated key Schemas and keys drawn from them, for the identity laws'
 * tests (`key-laws`, `key-codec`): scalars, literal unions, tuples, structs,
 * a struct holding another entity's structured id, and the shapes the
 * identity design names (`-0`, the ends of the safe range, text that prints
 * like a number, a separator inside a part) with row 78's that apply to a key.
 */
import { Schema } from 'effect'
import { Id, Text } from '@doeixd/metakit/domain'
import { shapes, type Shape } from './shapes.js'

const MAX = Number.MAX_SAFE_INTEGER

/** The shapes of a key a generated test draws, each counted by `shapeCounts`. */
export const keyShapes = {
  minusZero: { label: '-0 beside 0' },
  safeEnds: { label: 'the ends of the safe range' },
  numericText: { label: 'text that prints like a number' },
  separator: { label: 'a separator inside a part' },
  builtApart: { label: 'two equal keys built apart' },
  astral: { label: 'text past the basic plane beside text near its end' },
} as const

type KeyShape = (typeof keyShapes)[keyof typeof keyShapes]

/** The shapes every key law's test must draw at least once. */
export const keyApplies: ReadonlyArray<Shape | KeyShape> = [
  shapes.delimiterKey,
  shapes.controlText,
  shapes.caseOnlyLiterals,
  ...Object.values(keyShapes),
]

const texts: ReadonlyArray<string> = [
  '',
  'a',
  ...shapes.caseOnlyLiterals.literals,
  '1',
  '01',
  '-0',
  '1e3',
  'a/b',
  'a:b',
  'a,b',
  '","',
  ...shapes.delimiterKey.keys,
  ...shapes.controlText.values,
  '\u{ffff}',
  '\u{10000}',
  '\u{1f600}',
  'é',
  '"',
  '\\',
]
const ints: ReadonlyArray<number> = [0, -0, 1, -1, 42, MAX, -MAX, MAX - 1]

/** The shapes `value`, a text or a number part, draws. */
export const shapesOfPart = (value: unknown): ReadonlyArray<Shape | KeyShape> => {
  const out: Array<Shape | KeyShape> = []
  if (typeof value === 'number') {
    if (Object.is(value, -0)) out.push(keyShapes.minusZero)
    if (Math.abs(value) === MAX) out.push(keyShapes.safeEnds)
  }
  if (typeof value === 'string') {
    if (value !== '' && !Number.isNaN(Number(value))) out.push(keyShapes.numericText)
    if (/[/:,"]/.test(value)) out.push(keyShapes.separator)
    if ((shapes.delimiterKey.keys as ReadonlyArray<string>).includes(value)) {
      out.push(shapes.delimiterKey)
    }
    if ((shapes.controlText.values as ReadonlyArray<string>).includes(value)) {
      out.push(shapes.controlText)
    }
    if ((shapes.caseOnlyLiterals.literals as ReadonlyArray<string>).includes(value)) {
      out.push(shapes.caseOnlyLiterals)
    }
    if (value === '\u{ffff}' || value.codePointAt(0)! > 0xffff) out.push(keyShapes.astral)
  }
  return out
}

/** Every scalar part of a drawn key. */
export const partsOf = (value: unknown): ReadonlyArray<unknown> =>
  Array.isArray(value)
    ? value.flatMap(partsOf)
    : typeof value === 'object' && value !== null
      ? Object.values(value).flatMap(partsOf)
      : [value]

/** A key Schema with a way to draw one of its keys, fresh each time. */
export interface Generated {
  readonly label: string
  readonly schema: Schema.Codec<unknown, unknown>
  readonly draw: (random: () => number) => unknown
}

const pick = <A>(random: () => number, items: ReadonlyArray<A>): A =>
  items[Math.floor(random() * items.length)]!

const Tenant = Id.make('Tenant')
const Warehouse = Id.make('Warehouse')
const nonEmpty = texts.filter(text => text !== '')

const scalars: ReadonlyArray<Generated> = [
  { label: 'text', schema: Text.wellFormed, draw: random => pick(random, texts) },
  { label: 'int', schema: Schema.Int, draw: random => pick(random, ints) },
  { label: 'boolean', schema: Schema.Boolean, draw: random => random() < 0.5 },
  {
    label: 'literals',
    schema: Schema.Literals(['a', 'A', 'b']),
    draw: random => pick(random, ['a', 'A', 'b']),
  },
  { label: 'an Id', schema: Tenant, draw: random => pick(random, nonEmpty) },
]

/** A struct whose `at` part is another entity's structured id: a nested reference. */
const Place = Id.make('Place', Schema.Struct({ tenant: Tenant, warehouse: Warehouse }))

const composite = (random: () => number, depth: number): Generated => {
  const roll = random()
  if (depth === 0 || roll < 0.3) return pick(random, scalars)
  if (roll < 0.55) {
    const parts = Array.from({ length: 1 + Math.floor(random() * 3) }, () =>
      composite(random, depth - 1),
    )
    return {
      label: `[${parts.map(part => part.label).join(', ')}]`,
      schema: Schema.Tuple(parts.map(part => part.schema)),
      draw: next => parts.map(part => part.draw(next)),
    }
  }
  if (roll < 0.85) {
    const parts = Array.from(
      { length: 1 + Math.floor(random() * 3) },
      (_, i) => [`f${i}`, composite(random, depth - 1)] as const,
    )
    return {
      label: `{${parts.map(([name, part]) => `${name}: ${part.label}`).join(', ')}}`,
      schema: Schema.Struct(Object.fromEntries(parts.map(([name, part]) => [name, part.schema]))),
      draw: next => Object.fromEntries(parts.map(([name, part]) => [name, part.draw(next)])),
    }
  }
  return {
    label: '{ at: Place, n: int }',
    schema: Schema.Struct({ at: Place, n: Schema.Int }),
    draw: next => ({
      at: { tenant: pick(next, nonEmpty), warehouse: pick(next, nonEmpty) },
      n: pick(next, ints),
    }),
  }
}

// Mulberry32, as in sql-parity.test.ts.
export const seeded = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

/**
 * A seeded draw of a whole number below a bound, for a test that walks or
 * samples. It scales the whole fraction: the low bits of a linear congruential
 * generator repeat within a few draws, so `state % 2` only alternates
 * (`seeded-draws-census.test.ts`).
 */
export const drawBelow = (seed: number) => {
  const random = seeded(seed)
  return (bound: number): number => Math.floor(random() * bound)
}

/** `count` key Schemas, the scalars first, then tuples and structs up to three deep. */
export const generateKeys = (seed: number, count: number): ReadonlyArray<Generated> => {
  const random = seeded(seed)
  return [
    ...scalars,
    {
      label: '[text, text]',
      schema: Schema.Tuple([Text.wellFormed, Text.wellFormed]),
      draw: next => [pick(next, texts), pick(next, texts)],
    },
    ...Array.from({ length: Math.max(0, count - scalars.length - 1) }, () => composite(random, 3)),
  ]
}

/**
 * `count` keys of `generated`, with every key drawn twice, built apart, so
 * equal keys that are not the same object meet in every pair test.
 */
export const drawKeys = (
  generated: Generated,
  random: () => number,
  count: number,
): ReadonlyArray<unknown> => {
  const out: Array<unknown> = []
  for (let i = 0; i < count; i++) {
    const state = random() * 2 ** 32
    out.push(generated.draw(seeded(state)), generated.draw(seeded(state)))
  }
  return out
}
