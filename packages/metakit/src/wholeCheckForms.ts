/**
 * The known forms the whole check (`wholeCheck.ts`) walks inside, read off a
 * declaration's AST: a `Schema.Class`'s fields, a `Schema.Redacted`'s value,
 * a map's keys and values. The copy a check makes (`stateCopyForms.ts`)
 * reads them too.
 */
import { Option, Predicate, SchemaAST } from 'effect'

/** The field struct a `Schema.Class` declaration holds; none for any other AST. */
export const classFields = (ast: SchemaAST.AST): Option.Option<SchemaAST.AST> =>
  SchemaAST.isDeclaration(ast) &&
  ast.annotations?.['~constructor'] !== undefined &&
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
  Predicate.isObject(ast.annotations?.representation) &&
  ast.annotations.representation['id'] === 'effect/schema/Redacted' &&
  ast.typeParameters.length === 1
    ? Option.some(ast.typeParameters[0]!)
    : Option.none()

interface MapForm {
  readonly key: SchemaAST.AST
  readonly value: SchemaAST.AST
  /** The entries of a value the parse accepted, a copy a check made; none where it is not of this form. */
  readonly entries: (value: unknown) => Option.Option<Iterable<readonly [unknown, unknown]>>
}

/**
 * The key and value Schemas of a `Schema.ReadonlyMap` declaration; none for
 * any other AST (a `Schema.HashMap` is declined where it is bound: no copy
 * rebuilds one without bundling Effect's `HashMap`). Effect's parse checks its
 * entries as a list of `[key, value]` pairs, so decoded form walks each key
 * and value too.
 */
export const mapOf = (ast: SchemaAST.AST): Option.Option<MapForm> => {
  if (
    !SchemaAST.isDeclaration(ast) ||
    !Predicate.isObject(ast.annotations?.representation) ||
    ast.typeParameters.length !== 2
  ) {
    return Option.none()
  }
  const [key, value] = ast.typeParameters as readonly [SchemaAST.AST, SchemaAST.AST]
  switch (ast.annotations.representation['id']) {
    case 'effect/schema/ReadonlyMap':
      return Option.some({
        key,
        value,
        entries: held => (held instanceof Map ? Option.some(held.entries()) : Option.none()),
      })
    default:
      return Option.none()
  }
}
