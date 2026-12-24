/**
 * Runtime reading, canonical ordering, rebuilding, equality, and set write
 * helpers for sets declared with `Sets.of(Element)`. Carried on the
 * declaration's `metakit/set` annotation so pages that declare no set keep
 * none of this module. What a write stores is the writer's plan's
 * (`writePlanOf` in `writeHoldsOf.ts`), which reads this declaration.
 */
import { Effect, Schema, SchemaAST, SchemaIssue } from 'effect'
import { registerCollection, SET_ANNOTATION_KEY } from './collectionOrigin.js'
import { freeze, isOf, setProto, setFromRows } from './platform.js'
import { readable } from './pathStore.js'
import { sameStored } from './storedSame.js'

/**
 * A declared set's hold (shared by `Sets.of`'s annotation for `writeHoldsOf`
 * and by `writeHoldsCodec`'s wire hydration): a list is stored as a `Set`, and
 * the held set is kept only when it is the set the write stores (`sameStored`),
 * so a write that changes nothing returns what it was given.
 */
export const makeSetHold =
  (): ((value: unknown, previous?: unknown) => unknown) =>
  (value: unknown, previous?: unknown): unknown => {
    const prev = readable(previous)
    const next = Array.isArray(value) ? setFromRows(value) : value
    return next instanceof Set && prev instanceof Set && sameStored(prev, next) ? prev : next
  }

const setShape = <E extends Schema.Top>(element: E) => {
  const info = freeze({
    element: element.ast,
    list: Schema.Array(element).ast,
    fromArray: setFromRows,
    hold: makeSetHold(),
  })
  const schema = Schema.ReadonlySet(element).annotate({ [SET_ANNOTATION_KEY]: info })
  return { schema, info }
}

/** Make the declaration and its immutable set reader together. */
export const declaredSet = <E extends Schema.Top>(element: E): Schema.$ReadonlySet<E> => {
  const { schema, info } = setShape(element)
  registerCollection(schema.ast, { key: SET_ANNOTATION_KEY, info })
  return schema
}

/** A set shape for history's copy and whole-value walk. Only the original
 * declaration may decide whether an input set satisfies its parser. */
export const checkedSet = (
  source: SchemaAST.Declaration,
  member: SchemaAST.AST,
): SchemaAST.Declaration => {
  const { schema, info } = setShape(Schema.make<Schema.Top>(member))
  const { run, typeParameters } = source
  const local = new SchemaAST.Declaration(
    schema.ast.typeParameters,
    () => {
      let parse: ReturnType<typeof run> | undefined
      return (input, _self, options) => {
        if (!isOf(input, setProto))
          return Effect.fail(new SchemaIssue.InvalidType(source, input, options))
        parse ??= Reflect.apply(run, source, [typeParameters])
        return parse(input, source, options)
      }
    },
    schema.ast.annotations,
    source.checks,
    undefined,
    source.context,
  )
  registerCollection(local, { key: SET_ANNOTATION_KEY, info })
  return local
}
