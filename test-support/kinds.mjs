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
