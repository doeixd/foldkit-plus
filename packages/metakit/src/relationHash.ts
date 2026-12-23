/**
 * Reader-side content identity for a typed `Relation`: computes the full
 * 256-bit `metakit/relation@1` SHA-256 digest over the relation's name, both
 * endpoint Schema interfaces, and its `by` / `key` field selectors.
 *
 * Kept separate from `relation.ts` so value modules never import hash or
 * Schema-interface readers (and relations over unhashable Schemas remain valid
 * for in-memory evaluation).
 */
import { Effect, Option, Schema, type SchemaAST } from 'effect'
import type { EncodeError } from './artifactSchema.js'
import { digest, domains, Unhashable, type Digest } from './hash.js'
import type { RelationRef } from './relatedRows.js'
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

/** The Schema of the rows `relation` reaches, which one that names one end only declares too. */
export const relatedRowAst = (relation: RelationRef): Option.Option<SchemaAST.AST> =>
  'from' in relation && Schema.isSchema(relation.from)
    ? Option.some(relation.from.ast)
    : Option.none()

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

/**
 * The digest a fold over `relation`'s rows holds, in an artifact and in every
 * hash. A relation that does not say both of its ends has none: its name says
 * neither whose rows they are nor which. A term over it is evaluated like any
 * other, and a reader that keeps answers by hash keeps none for it.
 */
export const relationDigest = (relation: RelationRef): Effect.Effect<RelationId, EncodeError> =>
  isTypedRelation(relation)
    ? relationFingerprint(relation)
    : Effect.fail(
        new Unhashable({
          reason: 'unidentified',
          detail: `the relation "${relation.name}" does not say both of its ends, so a fold over its rows has no artifact and no hash; declare it with Relation.define({ name, from, to, by, key })`,
        }),
      )
