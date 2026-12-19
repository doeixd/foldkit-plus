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
export { isFiniteNumber, isInteger, isText, present } from './schemaAdmits.js'
export { textChecksOf, type TextChecks } from './ops/textChecks.js'
