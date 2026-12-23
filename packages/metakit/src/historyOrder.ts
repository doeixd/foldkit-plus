/**
 * The order a history and a journal record a set's members and a map's entries
 * in. Neither has an order to MetaKit, so two that hold the same are written as
 * one text, whatever order each was built in.
 */
import { Option, Result, Schema, SchemaAST, SchemaGetter } from 'effect'
import { canonical, type Hashable } from './hash.js'
import { childElementAst, escapeWireValue } from './historyEscape.js'
import { create, protoOf } from './platform.js'
import { byCodePoint } from './textOrder.js'
import { mapOf, representationOf } from './wholeCheckForms.js'

/**
 * `items`, encoded members or entries of a value of `ast`, by the canonical text
 * each is recorded as, by code point. An entry's text begins with its key's, so entries go by
 * key and then by value. Two of one text are both kept, and either may come
 * first: the record is the same. One with no canonical text (a lone surrogate)
 * has no digest either, and stays behind the others in the order it came in.
 */
const inRecordedOrder = <A>(items: ReadonlyArray<A>, ast: SchemaAST.AST): ReadonlyArray<A> => {
  // A set and a map declare one Schema for each of theirs: a member's place says nothing of it.
  const each = childElementAst(ast, 0)
  const texts: Array<{ readonly item: A; readonly text: string }> = []
  const without: Array<A> = []
  for (const item of items) {
    // cast: an escaped value is JSON
    const text = canonical(escapeWireValue(item, each) as Hashable)
    if (Result.isSuccess(text)) texts.push({ item, text: text.success })
    else without.push(item)
  }
  texts.sort((a, b) => byCodePoint(a.text, b.text))
  return [...texts.map(({ item }) => item), ...without]
}

/** `list` as JSON, its items written in the recorded order of `ast`. */
const ordered = (list: Schema.Codec<ReadonlyArray<unknown>>, ast: SchemaAST.AST) =>
  Schema.Array(Schema.Json).pipe(
    Schema.decodeTo(Schema.toCodecJson(list), {
      decode: SchemaGetter.passthrough(),
      // cast: a list is encoded to a list
      encode: SchemaGetter.transform((items: Schema.Json) =>
        inRecordedOrder(items as ReadonlyArray<Schema.Json>, ast),
      ),
    }),
  )

/** `ast`, where it is a declared set or map whose parts have their codecs, writing them in the recorded order; any other node as it is. */
export const recordedInOrder = (ast: SchemaAST.AST): SchemaAST.AST => {
  if (!SchemaAST.isDeclaration(ast)) return ast
  const isSet = representationOf(ast) === 'effect/schema/ReadonlySet'
  if (!isSet && Option.isNone(mapOf(ast))) return ast
  const link = isSet
    ? ([member]: ReadonlyArray<Schema.Codec<unknown>>) =>
        Schema.link<ReadonlySet<unknown>>()(ordered(Schema.Array(member!), ast), {
          decode: SchemaGetter.transform(members => new Set(members)),
          encode: SchemaGetter.transform(held => [...held]),
        })
    : ([key, value]: ReadonlyArray<Schema.Codec<unknown>>) =>
        Schema.link<ReadonlyMap<unknown, unknown>>()(
          ordered(Schema.Array(Schema.Tuple([key!, value!])), ast),
          {
            // cast: the list decoded is of pairs
            decode: SchemaGetter.transform(
              entries => new Map(entries as ReadonlyArray<readonly [unknown, unknown]>),
            ),
            encode: SchemaGetter.transform(held => [...held]),
          },
        )
  return Object.assign(create(protoOf(ast)), ast, {
    annotations: { ...ast.annotations, toCodecJson: link },
  })
}
