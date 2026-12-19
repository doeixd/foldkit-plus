/**
 * What a Schema admits, read off its AST: the members that hold a value, a
 * finite number, a safe integer, text with no NUL. Builders read these when
 * a definition is built and readers when they judge one, so they sit apart
 * from the kind readers of `ops/kind.ts`, so building a definition reaches no reader.
 */
import { Option, Predicate, SchemaAST } from 'effect'
import { optionInner } from './absenceShape.js'
import { DOMAIN_ANNOTATION_KEY } from './domain/annotation.js'
import { NumericCheck, readNumericCheck } from './schemaNumericChecks.js'

/** Whether one of `checks`, or a check grouped in one, is a numeric check of one of `kinds`. */
const declares = (
  checks: ReadonlyArray<SchemaAST.Check<unknown>> | undefined,
  kinds: ReadonlyArray<'int' | 'finite'>,
): boolean =>
  (checks ?? []).some(
    check =>
      Option.exists(readNumericCheck(check), numeric =>
        NumericCheck.$is('Kind')(numeric) ? kinds.includes(numeric.kind) : false,
      ) ||
      (check._tag === 'FilterGroup' && declares(check.checks, kinds)),
  )

/** `ast` with its lazy (`Schema.suspend`) wrappers opened; a cycle of them stops where it began. */
export const unwrapSuspend = (ast: SchemaAST.AST): SchemaAST.AST => {
  let current = ast
  const seen = new Set<SchemaAST.AST>()
  while (SchemaAST.isSuspend(current) && !seen.has(current)) {
    seen.add(current)
    current = current.thunk()
  }
  return current
}

/** The property `name` of a struct Schema. */
export const propertyOf = (
  member: SchemaAST.Objects,
  name: string,
): Option.Option<SchemaAST.PropertySignature> =>
  Option.fromUndefinedOr(member.propertySignatures.find(prop => prop.name === name))

/** The members of `ast` other than null and undefined; an `Option`'s are its value's, which a path reads. */
export const present = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> => {
  if (SchemaAST.isUnion(ast)) return ast.types.flatMap(present)
  const inner = optionInner(ast)
  if (Option.isSome(inner)) return present(inner.value)
  return SchemaAST.isNull(ast) || SchemaAST.isUndefined(ast) ? [] : [ast]
}

/** A number Schema that admits neither NaN nor an infinity (`Schema.Int`, `Schema.Finite`). */
export const isFiniteNumber = (ast: SchemaAST.AST): boolean =>
  SchemaAST.isNumber(ast) && declares(ast.checks, ['int', 'finite'])

/** A number Schema that admits only safe integers (`Schema.Int`). */
export const isInteger = (ast: SchemaAST.AST): boolean =>
  SchemaAST.isNumber(ast) && declares(ast.checks, ['int'])

/** A check that refuses text holding a NUL: the one `Text.schema` makes, by its annotation. */
export const declaresNoNul = (check: SchemaAST.Check<unknown>): boolean => {
  const domain: unknown = check.annotations?.[DOMAIN_ANNOTATION_KEY]
  return (
    Predicate.hasProperty(domain, 'kind') &&
    (domain.kind === 'text' || domain.kind === 'id' || domain.kind === 'ordinal')
  )
}

const refusesNul = (checks: ReadonlyArray<SchemaAST.Check<unknown>>): boolean => {
  for (const check of checks) {
    if (check._tag === 'FilterGroup') {
      if (refusesNul(check.checks)) return true
      continue
    }
    if (declaresNoNul(check)) return true
  }
  return false
}

/**
 * Text `Text.schema` from `@doeixd/metakit/domain` describes, refinements after it
 * included: text holding no NUL, recognised by the annotation on the check
 * that refuses one (an annotation on the Schema alone refuses nothing).
 */
export const isText = (ast: SchemaAST.AST): boolean =>
  SchemaAST.isString(ast) && refusesNul(ast.checks ?? [])
