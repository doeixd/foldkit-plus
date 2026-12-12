export {
  fractionBesideInteger,
  isAlwaysInteger,
  isFraction,
  isIntegerLiteral,
  isIntegerOperand,
  isIntegerTerm,
} from './ops/integerTerm.js'
export {
  cannotRefuse,
  isPortableRead,
  isPortableValue,
  isSafeNumber,
  isSafeRead,
  kindOf,
} from './ops/kind.js'
export { maxMagnitude as maxAbsOfAst } from './passes/shapeSchema.js'
export { isFiniteNumber, isInteger, isText, present } from './schemaAdmits.js'
export { textChecksOf, type TextChecks } from './ops/textChecks.js'
