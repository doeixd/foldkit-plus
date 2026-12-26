/**
 * Consumer of `exportComposedA.ts`: re-exports each value unannotated and holds
 * the positive and negative type tests. Checked by
 * `tsc -b examples/metakit/tsconfig.declarations.json`.
 */
import * as Language from '@doeixd/metakit/language'
import { addFn, addOp, composedLanguage, negateOp, restrictedLanguage } from './exportComposedA.js'

export const composedExports = {
  addFn,
  addOp,
  composedLanguage,
  restrictedLanguage,
  composedAdd: composedLanguage.families.math.add,
  restrictedAdd: restrictedLanguage.families.math.add,
  restrictedDescription: Language.describe(restrictedLanguage),
}

// Positive: the imported operations keep their signature through both Languages.
export const sum = addOp(1, 2)
export const negated = composedLanguage.families.sign.negate(5)
export const keptAdd = restrictedLanguage.families.math.add
export const keptNegate: typeof negateOp = restrictedLanguage.families.sign.negate

// @ts-expect-error add takes two arguments, not three
addOp(1, 2, 3)
// @ts-expect-error add takes two arguments, not one
addOp(1)
// @ts-expect-error the restriction kept only math.add, not math.subtract
restrictedLanguage.families.math.subtract
// @ts-expect-error the composed language has no family "other"
composedLanguage.families.other
// @ts-expect-error restrict takes only members of the named family
Language.restrict(composedLanguage, { math: { negate: composedLanguage.families.sign.negate } })
// @ts-expect-error restrict names only families the language has
Language.restrict(composedLanguage, { other: {} })
