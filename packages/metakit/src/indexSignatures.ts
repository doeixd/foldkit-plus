/**
 * Which of a record's index signatures a key falls under, by Effect's own
 * choice. A record may have several (`note_…` and `priv_…` keys), a key may
 * fall under more than one, and Effect checks its value against each. Every
 * reader that steps to a key asks here: the first signature alone is the
 * wrong one for a key it does not take.
 */
import { SchemaAST } from 'effect'
import { filter, includes } from './platform.js'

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

/** Every index signature of `ast` that `key` falls under, in the order they are written; a value at `key` is held to each. */
export const signaturesOf = (
  ast: SchemaAST.Objects,
  key: PropertyKey,
): ReadonlyArray<SchemaAST.IndexSignature> =>
  // Asked of a record holding only `key`, so no value of the caller's is read.
  filter(ast.indexSignatures, ({ parameter }) =>
    includes(indexKeys({ [key]: true }, parameter), key),
  )
