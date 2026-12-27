/**
 * Two sets that hold the same are one value, so a digest, a machine's hash and
 * a history say the same of both, whatever order each was built or passed on
 * in. The text of Effect's own `Schema.toCodecJson` follows the order a set is
 * held in, which is not ours to say.
 *
 * `pnpm mutate packages/metakit/test/set-digest.mutations.ts`.
 */
import { createHash } from 'node:crypto'
import { Effect, HashMap, HashSet, Option, Redacted, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Sets, Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as History from '@doeixd/metakit/history'
import * as Machine from '@doeixd/metakit/machine'
import { redactedJson } from '../src/redactedJson.js'

const Tags = Sets.of(Schema.Int)
const State = Schema.Struct({ tags: Tags })
const Go = Transition.make({
  state: State,
  input: State,
  apply: ({ state, input }) => [Transition.set(state.tags, input.tags)],
})
/** The same members in the order each is sorted in by some reader, and in none. */
const orders = [
  [2, 10, 1],
  [1, 2, 10],
  [1, 10, 2],
]
const digest = <A>(schema: Schema.Codec<A, unknown>, value: A) =>
  Effect.runPromise(Artifact.outputDigest(schema, value))
const one = <A>(values: ReadonlyArray<A>) => new Set(values).size === 1

describe('a digest of what holds a set', () => {
  it('is one however the set was built, or passed on by a step', async () => {
    const states = orders.flatMap(order => {
      const built = { tags: new Set(order) }
      const stepped = Transition.step(Go, { tags: new Set<number>() }, built)
      return [built, Result.getOrThrow(stepped).state]
    })
    expect(one(await Promise.all(states.map(state => digest(State, state))))).toBe(true)
    expect(await digest(State, { tags: new Set([1, 2]) })).not.toBe(await digest(State, states[0]!))
  })

  const Point = Schema.Struct({ at: Schema.Option(Tags) })
  const patterns = [/a/, /b/]
  class Holder extends Schema.Class<Holder>('Holder')({ tags: Tags, n: Schema.Int }) {}
  interface Nest {
    readonly tags: ReadonlySet<number>
    readonly in: ReadonlyArray<Nest>
  }
  const Nest: Schema.Codec<Nest> = Schema.Struct({
    tags: Tags,
    in: Schema.Array(Schema.suspend((): Schema.Codec<Nest> => Nest)),
  })
  const kinds: ReadonlyArray<readonly [string, () => ReadonlyArray<Promise<string>>]> = [
    [
      'sets in a set, under an Option',
      () =>
        [
          [1, 2],
          [2, 1],
        ].map(([a, b]) =>
          digest(
            Schema.ReadonlySet(Point),
            new Set([a!, b!].map(n => ({ at: Option.some(new Set([n, 10, 2])) }))),
          ),
        ),
    ],
    [
      'a class that holds a set',
      () => orders.map(order => digest(Holder, new Holder({ tags: new Set(order), n: 1 }))),
    ],
    [
      'a Schema that holds itself',
      () =>
        orders.map(order => {
          const leaf = { tags: new Set(order), in: [] }
          return digest(Nest, { tags: new Set(order), in: [leaf] })
        }),
    ],
    [
      'a HashSet',
      () => orders.map(order => digest(Schema.HashSet(Schema.Int), HashSet.fromIterable(order))),
    ],
    [
      'a Map',
      () =>
        orders.map(order =>
          digest(
            Schema.ReadonlyMap(Schema.Int, Tags),
            new Map(order.map(n => [n, new Set(order)])),
          ),
        ),
    ],
    [
      'a HashMap',
      () =>
        orders.map(order =>
          digest(
            Schema.HashMap(Schema.String, Schema.Int),
            HashMap.fromIterable(order.map(n => [`${n}`, n])),
          ),
        ),
    ],
    [
      'patterns, which equality does not order',
      () =>
        [patterns, [...patterns].reverse()].map(each =>
          digest(Schema.ReadonlySet(Schema.RegExp), new Set(each)),
        ),
    ],
    [
      'a set behind a codec of its own',
      () =>
        orders.map(order =>
          digest(Schema.fromJsonString(Schema.toCodecJson(State)), { tags: new Set(order) }),
        ),
    ],
  ]
  it.each(kinds)('is one for %s', async (_, digests) => {
    expect(one(await Promise.all(digests()))).toBe(true)
  })
})

it('a value that can hold no set has the digest of its own encoding, so an entry kept before is still found', async () => {
  const Stored = Schema.Struct({ n: Schema.NumberFromString })
  const canonical = '["metakit/output@1",{"n":"1"}]'
  expect(await digest(Stored, { n: 1 })).toBe(
    `sha256:${createHash('sha256').update(canonical).digest('hex')}`,
  )
})

it('a machine whose start holds the same set has one hash', async () => {
  const hashes = await Promise.all(
    orders.map(order =>
      Effect.runPromise(
        Artifact.machineHashes(
          Machine.make({
            state: State,
            start: { tags: new Set(order) },
            transitions: { Go },
          }),
        ),
      ),
    ),
  )
  expect(one(hashes.map(hash => JSON.stringify(hash)))).toBe(true)
})

it('a secret in a set is shown neither by its text nor by where it stands', () => {
  const Kept = Schema.ReadonlySet(
    Schema.Struct({ id: Schema.Int, secret: Schema.Redacted(Schema.String) }),
  )
  const shown = (secrets: ReadonlyArray<readonly [id: number, secret: string]>) =>
    JSON.stringify(
      Schema.encodeUnknownSync(redactedJson(Kept))(
        new Set(secrets.map(([id, secret]) => ({ id, secret: Redacted.make(secret) }))),
      ),
    )
  const secret = { _id: 'metakit/Redacted' }
  const expected = JSON.stringify([
    { id: 1, secret },
    { id: 2, secret },
  ])
  const orders = [
    [
      [1, 'a'],
      [2, 'z'],
    ],
    [
      [1, 'z'],
      [2, 'a'],
    ],
    [
      [2, 'a'],
      [1, 'z'],
    ],
    [
      [2, 'z'],
      [1, 'a'],
    ],
  ] as const
  expect(orders.map(shown)).toEqual(orders.map(() => expected))
})

it('a history of the same moves is one text', async () => {
  const machine = Machine.make({ state: State, transitions: { Go } })
  const texts = await Promise.all(
    orders.map(order =>
      Effect.runPromise(
        Effect.gen(function* () {
          const tags = new Set(order)
          const empty = yield* Effect.fromResult(History.recording(machine, { tags }))
          const { recording } = yield* Effect.fromResult(
            History.record(empty, { _tag: 'Go', input: { tags } }),
          )
          return yield* History.encode(machine, yield* History.finish(recording))
        }),
      ),
    ),
  )
  expect(one(texts)).toBe(true)
})
