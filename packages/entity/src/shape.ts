import { Match, SchemaAST } from 'effect'

/** What a schema's AST holds, read through Effect's own guards. A namespace, not an object (rule 29). */
export * as SchemaShape from './shapeMembers.js'

/** True for the `null` and `undefined` members that make a schema optional. */
export const isNullish = (ast: SchemaAST.AST): boolean =>
  SchemaAST.isNull(ast) || SchemaAST.isUndefined(ast)

/** True when every value the schema admits is a string. */
export const isText = (ast: SchemaAST.AST): boolean =>
  SchemaAST.isString(ast) ||
  SchemaAST.isTemplateLiteral(ast) ||
  (SchemaAST.isLiteral(ast) && typeof ast.literal === 'string') ||
  (SchemaAST.isUnion(ast) && ast.types.length > 0 && ast.types.every(isText))

/** Whether any of these checks is `Schema.isInt`, alone or inside a group (`isInt32`). */
const checksInteger = (checks: ReadonlyArray<SchemaAST.Check<unknown>>): boolean =>
  checks.some(check =>
    Match.value(check).pipe(
      Match.tagsExhaustive({
        Filter: filter => filter.annotations?.representation?.id === 'effect/schema/isInt',
        FilterGroup: group => checksInteger(group.checks),
      }),
    ),
  )

/**
 * The members of a schema with `null` and `undefined` set aside, so optional
 * text is still text, however many unions it lies in (a path to a nullable field
 * is one in another); a schema that is not a union is its one member.
 */
export const present = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> =>
  SchemaAST.isUnion(ast) ? ast.types.filter(member => !isNullish(member)).flatMap(present) : [ast]

/**
 * True when the AST is checked to hold integers (`Schema.isInt`, alone or in
 * a group such as `isInt32`). Read it from a schema's encoded side to ask
 * what the store holds.
 */
export const holdsIntegers = (ast: SchemaAST.AST): boolean => checksInteger(ast.checks ?? [])
