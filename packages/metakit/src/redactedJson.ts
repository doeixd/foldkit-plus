/**
 * A value's JSON as MetaKit writes it into a definition, a contract, a
 * manifest or a hash payload: Effect's `Schema.toCodecJson` of its type side,
 * except that every `Schema.Redacted` node, at any depth, writes the marker
 * `{ "_id": "metakit/Redacted" }` and never its value. Effect's own codec
 * writes a redacted value's plain text unless the Schema refuses JSON.
 */
import { type Redacted, Schema, SchemaAST, SchemaGetter } from 'effect'
import type { Hashable } from './hash.js'
import { create, facts, protoOf } from './platform.js'

/** What a redacted value is written as: that one was there, nothing of it. */
const REDACTED_MARKER = { _id: 'metakit/Redacted' } as const

const Marker = Schema.Struct({ _id: Schema.Literal(REDACTED_MARKER._id) })

const markerLink = Schema.link<Redacted.Redacted<unknown>>()(Marker, {
  decode: SchemaGetter.forbidden(
    () => 'a redacted value is written as a marker and is not read back',
  ),
  encode: SchemaGetter.transform(() => REDACTED_MARKER),
})

const isRedacted = (ast: SchemaAST.AST): boolean => {
  const representation: unknown = ast.annotations?.['representation']
  return (
    SchemaAST.isDeclaration(ast) &&
    typeof representation === 'object' &&
    representation !== null &&
    'id' in representation &&
    representation.id === 'effect/schema/Redacted'
  )
}

/** Effect's own map of a node's children (`SchemaAST.ts`), present at run time on every node that has them, absent from the published declarations. */
interface Recurs {
  readonly recur: (recur: (ast: SchemaAST.AST) => SchemaAST.AST) => SchemaAST.AST
}

const marked = facts<SchemaAST.AST, SchemaAST.AST>() // state: a node's marked form, made once (an AST never changes); it dies with the node

const mark = (ast: SchemaAST.AST): SchemaAST.AST => {
  const known = marked.get(ast)
  if (known !== undefined) return known
  const made: SchemaAST.AST = isRedacted(ast)
    ? // Its JSON link is replaced, and with it whatever `disallowJsonEncode` would refuse: the marker holds nothing of the value.
      Object.assign(create(protoOf(ast)), ast, {
        annotations: { ...ast.annotations, toCodecJson: () => markerLink },
      })
    : 'recur' in ast
      ? // cast: see `Recurs`; a suspended node's map is lazy, so a cycle ends at this memo
        (ast as unknown as Recurs).recur(mark)
      : ast
  marked.set(ast, made)
  return made
}

const codecs = facts<Schema.Top, Schema.Codec<unknown, Hashable>>() // state: one codec per Schema, keyed by its identity

/** `schema`'s type side as a JSON codec that writes every `Schema.Redacted` in it as `REDACTED_MARKER`. */
export const redactedJson = (schema: Schema.Top): Schema.Codec<unknown, Hashable> => {
  let codec = codecs.get(schema)
  if (codec === undefined) {
    // cast: the type side, which `toType` keeps, runs no transformation that could need a service, and `toCodecJson` writes JSON; canonical JSON refuses, as `'leaf'`, what is not.
    codec = Schema.toCodecJson(
      Schema.make<Schema.Codec<unknown>>(mark(SchemaAST.toType(schema.ast))),
    ) as Schema.Codec<unknown, Hashable>
    codecs.set(schema, codec)
  }
  return codec
}
