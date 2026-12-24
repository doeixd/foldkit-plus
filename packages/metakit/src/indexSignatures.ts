/**
 * Which of a record's index signatures a key falls under, by Effect's own
 * choice. A record may have several (`note_…` and `priv_…` keys), a key may
 * fall under more than one, and Effect checks its value against each. Every
 * reader that steps to a key asks here: the first signature alone is the
 * wrong one for a key it does not take. A key may be a declared field as
 * well: `declaredAt` gives all that holds it.
 */
import { SchemaAST } from 'effect'
import { concat, filter, includes } from './platform.js'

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

/** Every index signature of `ast` that `key` falls under, in the order they are written; a value at `key` is held to each. */
export const signaturesOf = (
  ast: SchemaAST.Objects,
  key: PropertyKey,
): ReadonlyArray<SchemaAST.IndexSignature> =>
  // Asked of a record holding only `key`, so no value of the caller's is read.
  filter(ast.indexSignatures, ({ parameter }) =>
    includes(indexKeys({ [key]: true }, parameter), key),
  )

/** What a record's Schema declares at a key: a field, or an index signature the key falls under. */
export type Declared = SchemaAST.PropertySignature | SchemaAST.IndexSignature

/** A property's key as an object holds it: a number is the text it is written as. */
const named = (key: PropertyKey): string | symbol => (typeof key === 'number' ? `${key}` : key)

/**
 * The field of `ast` that `key` names, where there is one, then every index
 * signature it falls under, in the order they are written. The value at
 * `key` is held to each, so what one of them says is not undone by another;
 * empty where nothing is declared.
 */
export const declaredAt = (ast: SchemaAST.Objects, key: string | symbol): ReadonlyArray<Declared> =>
  concat<Declared>(
    filter(ast.propertySignatures, ({ name }) => named(name) === key),
    signaturesOf(ast, key),
  )
