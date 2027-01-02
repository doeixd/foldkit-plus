/**
 * Declaration-emit fixture (#645 acceptance 4, the #640 class): defines a
 * composed and a restricted Language, a derived operation and a Fn with no type
 * annotations, for `exportComposedB.ts` to re-export. A TS2742/TS4023 here
 * fails `tsc -b examples/metakit/tsconfig.declarations.json` (`emitDeclarationOnly`).
 */
import { Schema } from 'effect'
import { Num } from '@doeixd/metakit'
import * as Fn from '@doeixd/metakit/fn'
import * as Language from '@doeixd/metakit/language'
import * as Operation from '@doeixd/metakit/operation'

export const Count = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10_000 }))

export const addFn = Fn.make({ a: Count, b: Count }, ({ a, b }) => Num.add(a, b)).returns(Count)

export const addOp = Operation.derived({
  id: 'composed.add',
  version: 1,
  definition: addFn,
  args: p => [p.a, p.b],
  claims: { commutative: true },
})

export const negateOp = Operation.define({
  id: 'composed.negate',
  version: 1,
  args: [Schema.Int],
  returns: Schema.Int,
})

const subtractOp = Operation.define({
  id: 'composed.subtract',
  version: 1,
  args: [Schema.Int, Schema.Int],
  returns: Schema.Int,
})

export const mathLanguage = Language.make({ math: { add: addOp, subtract: subtractOp } })
export const signLanguage = Language.make({ sign: { negate: negateOp } })
export const composedLanguage = Language.compose(mathLanguage, signLanguage)
export const restrictedLanguage = Language.restrict(composedLanguage, {
  math: { add: composedLanguage.families.math.add },
  sign: composedLanguage.families.sign,
})
