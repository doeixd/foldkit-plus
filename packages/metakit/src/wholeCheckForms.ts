/**
 * The known forms the whole check (`wholeCheck.ts`) walks inside, read off a
 * declaration's AST: a `Schema.Class`'s fields, a `Schema.Redacted`'s value,
 * a map's keys and values. The copy a check makes (`stateCopyForms.ts`)
 * reads them too.
 */
import { Option, SchemaAST } from 'effect'
import { create, freeze, isOf, mapItems, mapProto } from './platform.js'
import { priorAt } from './stateCopy.js'

/**
 * The options every parse a check runs is given: Effect's defaults, as a
 * frozen object with no prototype, so a key `Object.prototype` holds
 * (`disableChecks`) is never read as one of them.
 */
export const parseOptions: SchemaAST.ParseOptions = freeze(create(null))

/**
 * The `id` of the representation a declaration's own annotations name, read
 * by own keys only: a key `Object.prototype` holds is no annotation of it.
 */
export const representationOf = (ast: SchemaAST.Declaration): unknown =>
  priorAt(priorAt(ast.annotations, 'representation'), 'id')

/** The field struct a `Schema.Class` declaration holds; none for any other AST. */
export const classFields = (ast: SchemaAST.AST): Option.Option<SchemaAST.AST> =>
  SchemaAST.isDeclaration(ast) &&
  priorAt(ast.annotations, '~constructor') !== undefined &&
  ast.typeParameters.length === 1
    ? Option.some(SchemaAST.toType(ast.typeParameters[0]!))
    : Option.none()

/**
 * The Schema a `Schema.Redacted` declaration holds its value under; none for
 * any other AST. Effect's parse of a Redacted checks the value it hides, so
 * decoded form walks that value too: a Redacted is a known form, as an
 * `Option` is.
 */
export const redactedInner = (ast: SchemaAST.AST): Option.Option<SchemaAST.AST> =>
  SchemaAST.isDeclaration(ast) &&
  representationOf(ast) === 'effect/schema/Redacted' &&
  ast.typeParameters.length === 1
    ? Option.some(ast.typeParameters[0]!)
    : Option.none()

interface MapForm {
  readonly key: SchemaAST.AST
  readonly value: SchemaAST.AST
  /** The entries of a value the parse accepted, a copy a check made; none where it is not of this form. */
  readonly entriesOf: (value: unknown) => Option.Option<ReadonlyArray<readonly [unknown, unknown]>>
}

/**
 * The key and value Schemas of a `Schema.ReadonlyMap` declaration; none for
 * any other AST (a `Schema.HashMap` is declined where it is bound: no copy
 * rebuilds one without bundling Effect's `HashMap`). Effect's parse checks its
 * entries as a list of `[key, value]` pairs, so decoded form walks each key
 * and value too.
 */
export const mapOf = (ast: SchemaAST.AST): Option.Option<MapForm> => {
  if (!SchemaAST.isDeclaration(ast) || ast.typeParameters.length !== 2) return Option.none()
  const key = ast.typeParameters[0]!
  const value = ast.typeParameters[1]!
  switch (representationOf(ast)) {
    case 'effect/schema/ReadonlyMap':
      return Option.some({
        key,
        value,
        entriesOf: held => (isOf(held, mapProto) ? Option.some(mapItems(held)) : Option.none()),
      })
    default:
      return Option.none()
  }
}
