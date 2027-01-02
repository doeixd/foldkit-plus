/**
 * An explanation shows no text a Schema calls secret, whichever form the value
 * beside it takes: as a state stores it, or as a term reads it, where an
 * `Option` is what it holds, a set is its list and a class instance is the
 * record of its fields. The secret is raw text, as in a state nobody decoded:
 * the Schema alone says it is one.
 *
 * `pnpm mutate packages/metakit/test/explain-logical.mutations.ts`.
 */
import { Chunk, HashMap, HashSet, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Path } from '@doeixd/metakit'
import { scrubValue as explained } from '../src/guardExplainRedact.js'
import { REDACTED_MARKER } from '../src/redactedMarker.js'
import { scrubFlatWitness, scrubValue as printed, scrubWitnessReport } from '../src/valueScrub.js'
import { holdsText } from './support/text.js'

const SECRET = 'S3CRET'

interface Held {
  readonly schema: Schema.Top
  /** The value as a state stores it, and as a term reads it. */
  readonly stored: unknown
  readonly read: unknown
}

/** Each container, around a place that holds a secret somewhere. `Sets.of` is not one: it refuses to hold a secret. */
const containers: Readonly<Record<string, (held: Held) => Held>> = {
  Option: ({ schema, stored, read }) => ({
    schema: Schema.Option(schema),
    stored: Option.some(stored),
    read,
  }),
  NullOr: ({ schema, stored, read }) => ({ schema: Schema.NullOr(schema), stored, read }),
  'an optional field': ({ schema, stored, read }) => ({
    schema: Schema.Struct({ n: Schema.Int, a: Schema.optional(schema) }),
    stored: { n: 1, a: stored },
    read: { n: 1, a: read },
  }),
  'a dictionary': ({ schema, stored, read }) => ({
    schema: Schema.Record(Schema.String, schema),
    stored: { k: stored },
    read: { k: read },
  }),
  'an array': ({ schema, stored, read }) => ({
    schema: Schema.Array(schema),
    stored: [stored],
    read: [read],
  }),
  'a tuple': ({ schema, stored, read }) => ({
    schema: Schema.Tuple([Schema.Int, schema]),
    stored: [1, stored],
    read: [1, read],
  }),
  'a keyed list': ({ schema, stored, read }) => ({
    schema: Arr.keyed(Schema.Struct({ id: Schema.String, a: schema }), row => row.id),
    stored: [{ id: 'r', a: stored }],
    read: [{ id: 'r', a: read }],
  }),
  'Schema.ReadonlySet': ({ schema, stored, read }) => ({
    schema: Schema.ReadonlySet(schema),
    stored: new Set([stored]),
    read: [read],
  }),
  'Schema.HashSet': ({ schema, stored, read }) => ({
    schema: Schema.HashSet(schema),
    stored: HashSet.make(stored),
    read: [read],
  }),
  // A term has no other form of these: it holds what the state holds.
  'Schema.ReadonlyMap': ({ schema, stored, read }) => ({
    schema: Schema.ReadonlyMap(schema, schema),
    stored: new Map([[stored, stored]]),
    read: new Map([[read, read]]),
  }),
  'Schema.HashMap': ({ schema, stored, read }) => ({
    schema: Schema.HashMap(Schema.String, schema),
    stored: HashMap.make(['k', stored]),
    read: HashMap.make(['k', read]),
  }),
  'Schema.Chunk': ({ schema, stored, read }) => ({
    schema: Schema.Chunk(schema),
    stored: Chunk.make(stored),
    read: Chunk.make(read),
  }),
  'Schema.Result': ({ schema, stored, read }) => ({
    schema: Schema.Result(schema, schema),
    stored: Result.succeed(stored),
    read: Result.fail(read),
  }),
  'a tagged union': ({ schema, stored, read }) => ({
    schema: Schema.Union([
      Schema.TaggedStruct('A', { a: schema }),
      Schema.TaggedStruct('B', { a: Schema.Unknown }),
    ]),
    stored: { _tag: 'A', a: stored },
    read: { _tag: 'A', a: read },
  }),
  'a class': ({ schema, stored, read }) => {
    class Held extends Schema.Class<Held>('Held')({ n: Schema.Int, a: schema }) {}
    return {
      schema: Held,
      stored: Object.assign(Object.create(Held.prototype), { n: 1, a: stored }),
      read: { n: 1, a: read },
    }
  },
}

const secret: Held = {
  schema: Schema.Redacted(Schema.String),
  stored: SECRET,
  read: SECRET,
}
const names = Object.keys(containers)
const nested = names.flatMap(outer => names.map(inner => [outer, inner] as const))

/** Each door a value is shown through, given the value and its Schema. */
const doors: Readonly<Record<string, (value: unknown, schema: Schema.Top) => unknown>> = {
  'a guard explained': (value, schema) => explained(value, Option.some(schema.ast)),
  'a counterexample printed': (value, schema) => printed(value, Option.some(schema)),
  'a part of a counterexample printed': (value, schema) =>
    scrubFlatWitness({ 'state.a': value }, { state: Schema.Struct({ a: schema }) }),
}

describe.each(Object.entries(doors))('%s holds a value to its Schema in either form', (_, show) => {
  const hides = ({ schema, stored, read }: Held) => {
    expect(holdsText(show(read, schema), SECRET), 'as a term reads it').toBe(false)
    expect(holdsText(show(stored, schema), SECRET), 'as a state stores it').toBe(false)
  }

  it.each(names)('%s', name => hides(containers[name]!(secret)))

  it.each(nested)('%s of %s', (outer, inner) =>
    hides(containers[outer]!(containers[inner]!(secret))),
  )
})

it('an explanation shows what is beside the secret', () => {
  const { schema, read } = containers['a class']!(secret)
  expect(explained(read, Option.some(schema.ast))).toEqual({ n: 1, a: { _tag: 'Redacted' } })
  const set = Schema.ReadonlySet(Schema.Struct({ n: Schema.Int }))
  expect(explained([{ n: 1 }], Option.some(set.ast))).toEqual([{ n: 1 }])
})

it('a term over a record that holds an Effect set is explained, without its secret', () => {
  const State = Schema.Struct({
    held: Schema.Struct({
      n: Schema.Int,
      pins: Schema.ReadonlySet(secret.schema),
      more: Schema.HashSet(secret.schema),
    }),
  })
  // A state nobody decoded, as JSON gives one: its secrets are text.
  const undecoded = { held: { n: 1, pins: new Set([SECRET]), more: HashSet.make(SECRET) } }
  const shown = Expr.explain(Eq.is(Path.forSchema(State).held, null), Object(undecoded))
  expect(holdsText(shown, SECRET)).toBe(false)
})

it('a counterexample a step gives is printed without the secrets of a map', () => {
  const Login = Schema.Struct({ pin: secret.schema })
  const State = Schema.Struct({ logins: Schema.ReadonlyMap(Schema.String, Login) })
  const before = { logins: new Map([['k', { pin: SECRET }]]) }
  const report = { before, input: {}, after: before, violated: [], reproducer: SECRET }
  expect(holdsText(scrubWitnessReport('t', report, State, Option.none()), SECRET)).toBe(false)
})

it('a part of a counterexample no Schema describes is shown only beside no secret', () => {
  const show = (state: Schema.Top) => scrubFlatWitness({ 'state.gone.x': 'text' }, { state })
  expect(show(Schema.Struct({ n: Schema.Int }))).toEqual({ 'state.gone.x': 'text' })
  expect(show(Schema.Struct({ pin: secret.schema }))).toEqual({ 'state.gone.x': REDACTED_MARKER })
})

it('a counterexample shows the marker in the place of the secret, and a set as its members', () => {
  const schema = Schema.Struct({ n: Schema.Int, pin: secret.schema })
  expect(printed({ n: 1, pin: SECRET }, Option.some(schema))).toEqual({
    n: 1,
    pin: REDACTED_MARKER,
  })
  // Its Schema refuses the member, so the value is printed as it is.
  const refused = Schema.Struct({ set: Schema.HashSet(Schema.Int) })
  expect(printed({ set: HashSet.make('a') }, Option.some(refused))).toEqual({ set: ['a'] })
})
