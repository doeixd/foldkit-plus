/**
 * The kinds of field whose encoded form JSON does not write as it stands, each
 * as a Schema, a value and another one: what every place that keeps a value as
 * text is tried with (#1016, #1017). Under `JSON.stringify` alone a Set, a Map
 * and a set of sets are all `{}`, and a bigint throws.
 */
import { HashSet, Option, Schema } from 'effect'

const Tags = Schema.ReadonlySet(Schema.String)

const kind = (name, schema, one, other) => ({ name, schema, one, other })

export const kinds = [
  kind(
    'Set',
    Tags,
    () => new Set(['x', 'y']),
    () => new Set(['z']),
  ),
  kind(
    'HashSet',
    Schema.HashSet(Schema.String),
    () => HashSet.make('x', 'y'),
    () => HashSet.make('z'),
  ),
  kind(
    'Map',
    Schema.ReadonlyMap(Schema.String, Schema.Number),
    () => new Map([['x', 1]]),
    () => new Map([['x', 2]]),
  ),
  kind(
    'Date',
    Schema.Date,
    () => new Date(0),
    () => new Date(1),
  ),
  kind(
    'bytes',
    Schema.Uint8Array,
    () => new Uint8Array([1, 2]),
    () => new Uint8Array([3]),
  ),
  kind(
    'bigint',
    Schema.BigInt,
    () => 1n,
    () => 2n,
  ),
  kind(
    'Option',
    Schema.Option(Schema.Date),
    () => Option.some(new Date(0)),
    () => Option.none(),
  ),
  kind(
    'a list of Sets',
    Schema.Array(Tags),
    () => [new Set(['x'])],
    () => [new Set(['y'])],
  ),
  kind(
    'a record of Sets',
    Schema.Record(Schema.String, Tags),
    () => ({ k: new Set(['x']) }),
    () => ({ k: new Set(['y']) }),
  ),
]

const cycle = () => {
  const held = { in: [] }
  held.in.push(held)
  return held
}

const twice = () => {
  const one = { a: 1 }
  return { first: one, second: [one, one] }
}

const edge = (name, value, kept) => ({ name, value, kept })

/**
 * Values at the edge of what `JSON.stringify` writes as it was given, and
 * whether it does: every check of an encoded value answers alike. `-0` is kept
 * (it is written `0`, which equals it); a key holding `undefined` reads as no key.
 */
export const edges = [
  edge('-0', () => -0, true),
  edge('NaN', () => Number.NaN, false),
  edge('a hole in a list', () => Array(1), false),
  edge('undefined in a list', () => [undefined], false),
  edge('a key holding undefined', () => ({ a: undefined }), true),
  edge('an object with no prototype', () => Object.assign(Object.create(null), { a: 1 }), true),
  edge(
    'a Set under no prototype',
    () => Object.assign(Object.create(null), { a: new Set() }),
    false,
  ),
  edge(
    'a getter',
    () => ({
      get a() {
        return 1
      },
    }),
    true,
  ),
  edge(
    'a getter giving a Set',
    () => ({
      get a() {
        return new Set()
      },
    }),
    false,
  ),
  edge('a key named __proto__', () => JSON.parse('{"__proto__":{"a":1}}'), true),
  edge(
    'a Set under a key named __proto__',
    () => Object.defineProperty({}, '__proto__', { value: new Set(), enumerable: true }),
    false,
  ),
  edge('a list with its own toJSON', () => Object.assign([1], { toJSON: () => 2 }), false),
  edge('a boxed number', () => Object(1), false),
  edge('one object held twice', twice, true),
  edge('a value that holds itself', cycle, false),
]
