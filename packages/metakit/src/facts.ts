export {
  fractionBesideInteger,
  isAlwaysInteger,
  isFraction,
  isIntegerLiteral,
  isIntegerOperand,
  isIntegerTerm,
} from './ops/integerTerm.js'
export { isPortableValue, isSafeNumber } from './ops/admitted.js'
export { cannotRefuse, isPortableRead, isSafeRead, kindOf } from './ops/kind.js'
export { maxMagnitude as maxAbsOfAst } from './passes/shapeSchema.js'
export { foreignCallsIn, foreignRunBy, holdsOpaque } from './nodeReads.js'
export { optionAmbiguity } from './optionAmbiguity.js'
export { formOf, oneOfAsts, resolvePlace, type Place, wayMayMiss } from './pathSchema.js'
export { membersDroppingChecks, membersOf, type Members } from './absenceShape.js'
export { isFiniteNumber, isInteger, isText, propertyOf, unwrapSuspend } from './schemaAdmits.js'
export { textChecksOf, type TextChecks } from './ops/textChecks.js'
