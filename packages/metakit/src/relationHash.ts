/**
 * Reader-side content identity for a typed `Relation`: computes the full
 * 256-bit `metakit/relation@1` SHA-256 digest over the relation's name, both
 * endpoint Schema interfaces, and its `by` / `key` field selectors.
 *
 * Kept separate from `relation.ts` so value modules never import hash or
 * Schema-interface readers (and relations over unhashable Schemas remain valid
 * for in-memory evaluation).
 */
import { Effect, Schema } from 'effect'
import type { EncodeError } from './artifactSchema.js'
import { digest, domains, type Digest, type Unhashable } from './hash.js'
import { interfaceOfAst } from './schemaInterface.js'

/** Full 256-bit content digest of a typed `Relation` (`sha256:<hex>`, domain `metakit/relation@1`). */
export type RelationId = Digest<'relation'>

/** Minimal structural shape of a typed two-ended `Relation` read by `relationFingerprint`. */
export interface TypedRelationShape {
  readonly _tag: 'Relation'
  readonly name: string
  readonly from: Schema.Top
  readonly to: Schema.Top
  readonly by: ReadonlyArray<string>
  readonly key: ReadonlyArray<string>
}

// state: memoizes each immutable Relation's content digest for the life of the Relation object.
const cache = new WeakMap<object, RelationId>()

const isRelationTag = Schema.is(Schema.Literal('Relation'))

/** Whether `value` is a typed two-ended `Relation` carrying both endpoint Schemas and key selectors. */
export const isTypedRelation = (value: unknown): value is TypedRelationShape =>
  typeof value === 'object' &&
  value !== null &&
  '_tag' in value &&
  isRelationTag(value._tag) &&
  'from' in value &&
  value.from !== undefined &&
  'to' in value &&
  value.to !== undefined &&
  'by' in value &&
  Array.isArray(value.by) &&
  'key' in value &&
  Array.isArray(value.key)

/**
 * Compute the deterministic full 256-bit `RelationId` (`metakit/relation@1`)
 * of a typed `Relation`, memoized per `Relation` instance.
 */
export const relationFingerprint = (
  relation: TypedRelationShape,
): Effect.Effect<RelationId, Unhashable | EncodeError> => {
  const known = cache.get(relation)
  if (known !== undefined) return Effect.succeed(known)
  return Effect.gen(function* () {
    const from = yield* interfaceOfAst(relation.from.ast, `${relation.name}.from`)
    const to = yield* interfaceOfAst(relation.to.ast, `${relation.name}.to`)
    const id = yield* digest(domains.relation, {
      name: relation.name,
      from,
      by: relation.by,
      to,
      key: relation.key,
    })
    cache.set(relation, id)
    return id
  })
}
