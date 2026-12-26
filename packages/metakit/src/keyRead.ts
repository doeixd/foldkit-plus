/**
 * A key is compared by its value, an `Option`'s opened. Whether a read of the
 * key's field gives that value, asked by the pin of a test (`keyedPin.ts`), by a
 * key put into a region's test (`keyedRegion.ts`) and by one region's equality
 * put into another's (`keyEqualities.ts`).
 */
import { Option, SchemaAST } from 'effect'
import { membersDroppingChecks } from './absenceShape.js'
import { representationId } from './heldKind.js'
import { formOf } from './pathSchema.js'
import type { ReadPlan } from './readPlan.js'
import { takes } from './typeAdmits.js'

/**
 * Whether a value of `ast` is known to be no `Option`. `formOf` looks in no
 * declaration, so it cannot say so of a Redacted or a Date. One that carries a
 * name of Effect's is asked with two Options and must refuse both: one that
 * forges the name and takes only other Options would still be believed. Any other
 * declaration may take one, or is a class, which no test compares.
 */
const holdsNoOption = (ast: SchemaAST.AST): boolean =>
  formOf(ast) !== 'option' &&
  membersDroppingChecks(ast).every(member =>
    SchemaAST.isDeclaration(member)
      ? representationId(member)?.startsWith('effect/schema/') === true &&
        takes(member, Option.none()) === 'refused' &&
        takes(member, Option.some(null)) === 'refused'
      : formOf(member) === 'exact',
  )

/**
 * Whether `read` gives the key's value: one that may leave an Option closed, or
 * refuse it, does not. Every read of a key that is never an `Option` does.
 */
export const givesKey = ({ positions }: ReadPlan, ast: Option.Option<SchemaAST.AST>): boolean => {
  const end = positions.at(-1)
  return end === 'storage' || end === 'option' || Option.exists(ast, holdsNoOption)
}
