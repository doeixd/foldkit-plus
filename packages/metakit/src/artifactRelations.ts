/** The receiver's relations as a decode picks one: by the digest a fold holds, never by its name. */
import { Effect, Option, Schema } from 'effect'
import { ArtifactDecodeError } from './artifactSchema.js'
import { isAuthentic } from './made.js'
import type { Top as RelationTop } from './relation.js'
import { relationDigest } from './relationHash.js'

const DIGEST = /^sha256:[0-9a-f]{64}$/

/** Only the relation constructors stamp a relation with its row Schema; a RelationRef has no from. */
const isReceiverRelation = (value: unknown): value is RelationTop =>
  isAuthentic('relation', value) &&
  Schema.isSchema(Object.getOwnPropertyDescriptor(value, 'from')?.value)

/** The receiver's own relation list, copied by its positions before any decode can await. */
export const takeRelations = (options: {
  readonly relations?: ReadonlyArray<RelationTop>
}): Effect.Effect<ReadonlyArray<RelationTop>, ArtifactDecodeError> =>
  Effect.try({
    try: () => {
      const entry = Object.getOwnPropertyDescriptor(options, 'relations')
      if (entry === undefined) return []
      if (!('value' in entry)) throw new Error()
      const given: unknown = entry.value
      if (given === undefined) return []
      if (!Array.isArray(given) || Object.getPrototypeOf(given) !== Array.prototype) {
        throw new Error()
      }
      const length: unknown = Object.getOwnPropertyDescriptor(given, 'length')?.value
      if (typeof length !== 'number' || !Number.isSafeInteger(length) || length < 0) {
        throw new Error()
      }
      const relations: Array<RelationTop> = []
      for (let index = 0; index < length; index++) {
        const descriptor = Object.getOwnPropertyDescriptor(given, index)
        if (descriptor === undefined || !('value' in descriptor)) throw new Error()
        const relation: unknown = descriptor.value
        if (!isReceiverRelation(relation)) throw new Error()
        relations.push(relation)
      }
      return relations
    },
    catch: () =>
      new ArtifactDecodeError({
        phase: 'schema',
        path: 'options.relations',
        detail: 'give an own data array of relations made by Relation.define or Relation.make',
      }),
  })

/**
 * Finds the relation a fold over related rows names, among `given`. Each
 * one's digest is worked out once, at the first fold that asks, so an artifact
 * that folds no related rows asks for none.
 */
export const relationPicker = (
  given: ReadonlyArray<RelationTop>,
): ((name: string, id: string) => Effect.Effect<RelationTop, ArtifactDecodeError>) => {
  // state: the digests of `given`, worked out once within this decode.
  let byDigest: ReadonlyMap<string, RelationTop | 'two'> | undefined
  const digests = Effect.suspend(() =>
    byDigest !== undefined
      ? Effect.succeed(byDigest)
      : Effect.gen(function* () {
          const found = new Map<string, RelationTop | 'two'>()
          for (const relation of given) {
            // No artifact names a relation with no digest, so it can be nobody's choice.
            const id = yield* Effect.option(relationDigest(relation))
            if (Option.isNone(id)) continue
            const known = found.get(id.value)
            found.set(
              id.value,
              known === undefined || (known !== 'two' && known.slot === relation.slot)
                ? relation
                : 'two',
            )
          }
          byDigest = found
          return found
        }),
  )
  return (name, id) => {
    const refuse = (phase: 'schema' | 'scope', detail: string) =>
      Effect.fail(new ArtifactDecodeError({ phase, path: `Rows.over.${name}`, detail }))
    if (!DIGEST.test(id)) {
      return refuse(
        'schema',
        `the digest of the relation "${name}" is not "sha256:" and 64 lowercase hex digits`,
      )
    }
    return Effect.flatMap(digests, table => {
      const chosen = table.get(id)
      if (chosen === 'two') {
        return refuse(
          'scope',
          `two of the relations given are "${name}" declared twice, and a row holds rows under one of them; give the one the rows are attached with`,
        )
      }
      if (chosen === undefined) {
        return refuse(
          'scope',
          given.some(relation => relation.name === name)
            ? `the relation given as "${name}" is another one than the sender's: a name, an end or a field differs, or it is not made by Relation.define({ name, from, to, by, key })`
            : `no relation "${name}" is given; pass it to decode in \`relations\``,
        )
      }
      // The digest holds the name, so a sender writes both alike.
      return chosen.name === name
        ? Effect.succeed(chosen)
        : refuse('schema', `the digest is the relation "${chosen.name}"'s, not "${name}"'s`)
    })
  }
}
