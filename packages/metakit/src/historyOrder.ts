/**
 * The order a history and a journal record a set's members and a map's entries
 * in. Neither has an order to MetaKit, so two that hold the same are written as
 * one text, whatever order each was built in.
 */
import { Option, Result, Schema, SchemaAST, SchemaGetter } from 'effect'
import { canonical, type Hashable } from './hash.js'
import { escapeWireValue, wireLeaf } from './historyEscape.js'
import { create, protoOf } from './platform.js'
import { byCodePoint } from './textOrder.js'
import { historySetOf } from './collectionOrigin.js'
import { mapOf } from './wholeCheckForms.js'

/**
 * `items`, the encoded members of a set or entries of a map, by the canonical text
 * each is recorded as, by code point. An entry's text begins with its key's, so entries go by
 * key and then by value. Two of one text are both kept, and either may come
 * first: the record is the same. One with no canonical text (a lone surrogate)
 * has no digest either, and stays behind the others in the order it came in.
 */
const inRecordedOrder = <A>(items: ReadonlyArray<A>): ReadonlyArray<A> => {
  const texts: Array<{ readonly item: A; readonly text: string }> = []
  const without: Array<A> = []
  for (const item of items) {
    // cast: an escaped value is JSON
    const text = canonical(escapeWireValue(item) as Hashable)
    if (Result.isSuccess(text)) texts.push({ item, text: text.success })
    else without.push(item)
  }
  texts.sort((a, b) => byCodePoint(a.text, b.text))
  return [...texts.map(({ item }) => item), ...without]
}

/** An item as the list's own codec wrote it. */
const Encoded = wireLeaf((_): _ is unknown => true)

/** `list` as JSON, its items written in the recorded order. */
const ordered = (list: Schema.Codec<ReadonlyArray<unknown>>) =>
  Schema.Array(Encoded).pipe(
    Schema.decodeTo(Schema.toCodecJson(list), {
      // cast: what the list's own codec wrote of its items, on its way back to it
      decode: SchemaGetter.transform(items => items as Schema.Json),
      // cast: a list is encoded to a list
      encode: SchemaGetter.transform(items => inRecordedOrder(items as ReadonlyArray<unknown>)),
    }),
  )

/** `ast`, where it is a declared set or map whose parts have their codecs, writing them in the recorded order; any other node as it is. */
export const recordedInOrder = (ast: SchemaAST.AST): SchemaAST.AST => {
  if (!SchemaAST.isDeclaration(ast)) return ast
  const isSet = historySetOf(ast) !== undefined
  if (!isSet && Option.isNone(mapOf(ast))) return ast
  const link = isSet
    ? ([member]: ReadonlyArray<Schema.Codec<unknown>>) =>
        Schema.link<ReadonlySet<unknown>>()(ordered(Schema.Array(member!)), {
          decode: SchemaGetter.transform(members => new Set(members)),
          encode: SchemaGetter.transform(held => [...held]),
        })
    : ([key, value]: ReadonlyArray<Schema.Codec<unknown>>) =>
        Schema.link<ReadonlyMap<unknown, unknown>>()(
          ordered(Schema.Array(Schema.Tuple([key!, value!]))),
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
