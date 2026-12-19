/**
 * What the checker and the prover read off a Schema's checks, beyond what
 * partial evaluation needs (`kind.ts`): whether a number is an integer, and
 * the length bounds a string Schema sets.
 */
import { Option, SchemaAST } from 'effect'
import { declaresNoNul } from '../schemaAdmits.js'
import { lengthIn } from '../passes/shapeSchema.js'
import { readTextCheck, TextCheck } from '../schemaNumericChecks.js'

/**
 * What the checks on a string Schema ask of a value: a length in UTF-16
 * units at least `minLength` and at most `maxLength`, no NUL (`Text.schema`),
 * and `modelled` false where a check asks anything else (a pattern, a trim),
 * which a reader cannot show a value meets.
 */
export interface TextChecks {
  readonly minLength: number
  readonly maxLength: number
  readonly nulFree: boolean
  readonly modelled: boolean
}

export const textChecksOf = (ast: SchemaAST.AST): TextChecks => {
  let [nulFree, modelled] = [false, true]
  const read = (checks: ReadonlyArray<SchemaAST.Check<unknown>>): void => {
    for (const check of checks) {
      if (check._tag === 'FilterGroup') {
        read(check.checks)
        continue
      }
      if (declaresNoNul(check)) nulFree = true
      // A length bound is modelled: the Schema half of the Shape fact reads it.
      else if (!Option.exists(readTextCheck(check), TextCheck.$is('Length'))) modelled = false
    }
  }
  read(ast.checks ?? [])
  const length = Option.getOrElse(lengthIn(ast, 'utf16'), () => ({ min: 0, max: Infinity }))
  return { minLength: length.min, maxLength: length.max, nulFree, modelled }
}
