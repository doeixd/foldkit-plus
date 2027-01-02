/**
 * Which of a record's index signatures a key falls under, by Effect's own
 * choice. A record may have several (`note_…` and `priv_…` keys), a key may
 * fall under more than one, and Effect checks its value against each. Every
 * reader that steps to a key asks here: the first signature alone is the
 * wrong one for a key it does not take. A key may be a declared field as
 * well: `declaredAt` gives all that holds it.
 */
import { SchemaAST } from 'effect'
import { namedByEffect } from './checkIdentity.js'
import { flatChecks } from './flatChecks.js'
import { concat, every, filter, includes } from './platform.js'

/**
 * The keys of `input` Effect's parser reads under an index signature with
 * `parameter`: enumerable ones only. Effect 4.2 exports this at run time and
 * marks it internal; it is the parser's own choice (`SchemaAST.ts:2640`), so
 * the walk reads it rather than a copy.
 */
export const indexKeys = (input: object, parameter: SchemaAST.AST): ReadonlyArray<PropertyKey> =>
  // cast: the run-time export the parser itself calls, absent from the published declarations
  (
    SchemaAST as unknown as {
      readonly getIndexSignatureKeys: (
        input: object,
        parameter: SchemaAST.AST,
      ) => ReadonlyArray<PropertyKey>
    }
  ).getIndexSignatureKeys(input, parameter)

/** Asked of a record holding only `key`, so no value of the caller's is read. */
const under = ({ parameter }: SchemaAST.IndexSignature, key: PropertyKey): boolean =>
  includes(indexKeys({ [key]: true }, parameter), key)

/** A key layout that admits every string without calling a filter. */
export const isPlainStringIndex = (index: SchemaAST.IndexSignature): boolean =>
  SchemaAST.isString(index.parameter) && (index.parameter.checks ?? []).length === 0

/** Literal text and unconstrained string holes need no user predicate. */
export const plainTemplate = (key: SchemaAST.TemplateLiteral): boolean => {
  if (key.checks !== undefined || key.encoding !== undefined) return false
  for (let i = 0; i < key.parts.length; i++) {
    const part = key.parts[i]!
    if (part.checks !== undefined || part.encoding !== undefined) return false
    if (
      !SchemaAST.isString(part) &&
      !(SchemaAST.isLiteral(part) && typeof part.literal === 'string')
    )
      return false
  }
  return true
}

/** Effect's own checks, and none of the caller's. */
const onlyEffectChecks = (checks: SchemaAST.Checks | undefined): boolean =>
  checks === undefined || every(flatChecks(checks), namedByEffect)

/** Whether Effect says which keys are under `parameter` with no function of the caller's. */
const settled = (parameter: SchemaAST.AST): boolean =>
  parameter.encoding === undefined &&
  onlyEffectChecks(parameter.checks) &&
  (SchemaAST.isUnion(parameter)
    ? every(parameter.types, settled)
    : SchemaAST.isTemplateLiteral(parameter)
      ? every(parameter.parts, settled)
      : SchemaAST.isString(parameter) ||
        SchemaAST.isNumber(parameter) ||
        SchemaAST.isBigInt(parameter) ||
        SchemaAST.isLiteral(parameter) ||
        SchemaAST.isSymbol(parameter))

/** A property's key as an object holds it: a number is the text it is written as. */
const named = (key: PropertyKey): string | symbol => (typeof key === 'number' ? `${key}` : key)

/** The field `key` names, where there is one. */
const fieldsAt = (
  ast: SchemaAST.Objects,
  key: string | symbol,
): ReadonlyArray<SchemaAST.PropertySignature> =>
  filter(ast.propertySignatures, ({ name }) => named(name) === key)

/** What is declared at a key as far as no function of the caller's need be asked, and the index signatures it may also fall under. */
export const settledAt = (
  ast: SchemaAST.Objects,
  key: string,
): {
  readonly declared: ReadonlyArray<Declared>
  readonly unsettled: ReadonlyArray<SchemaAST.IndexSignature>
} => {
  const unsettled = filter(ast.indexSignatures, ({ parameter }) => !settled(parameter))
  return {
    declared: concat<Declared>(
      fieldsAt(ast, key),
      filter(ast.indexSignatures, index => !includes(unsettled, index) && under(index, key)),
    ),
    unsettled,
  }
}

/** Every index signature of `ast` that `key` falls under, in the order they are written; a value at `key` is held to each. */
export const signaturesOf = (
  ast: SchemaAST.Objects,
  key: PropertyKey,
): ReadonlyArray<SchemaAST.IndexSignature> =>
  filter(ast.indexSignatures, index => under(index, key))

// Copying precedes validation. A selector Effect may never reach cannot
// decide the error or authorize reconstruction. Other signatures still can.
export const signaturesForCopy = (
  ast: SchemaAST.Objects,
  key: PropertyKey,
  onFailure: () => void,
): ReadonlyArray<SchemaAST.IndexSignature> =>
  filter(ast.indexSignatures, index => {
    try {
      return under(index, key)
    } catch {
      onFailure()
      return false
    }
  })

/** What a record's Schema declares at a key: a field, or an index signature the key falls under. */
export type Declared = SchemaAST.PropertySignature | SchemaAST.IndexSignature

/**
 * The field of `ast` that `key` names, where there is one, then every index
 * signature it falls under, in the order they are written. The value at
 * `key` is held to each, so what one of them says is not undone by another;
 * empty where nothing is declared.
 */
export const declaredAt = (ast: SchemaAST.Objects, key: string | symbol): ReadonlyArray<Declared> =>
  concat<Declared>(fieldsAt(ast, key), signaturesOf(ast, key))
