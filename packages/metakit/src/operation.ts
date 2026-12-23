/**
 * Typed custom operations with checked algebraic claims (`@doeixd/metakit/operation`).
 *
 * An operation is declared once with `Operation.define`: its id, version,
 * argument and result Schemas, null rule and claims. The declaration is a
 * callable function that builds `Expr` nodes and carries its `ForeignOp`
 * descriptor. Evaluation checks arguments and results against the declared
 * Schemas so every claim's domain is enforced at run time. `Operation.validate`
 * walks the Schemas and refuses a definition an operation cannot carry; tests,
 * `Language.make` and `Conformance` call it, and a page need not.
 */
export {
  define,
  type AnyGenericOperation,
  type GenericOperation,
  type GenericSignature,
  type NotCore,
  type Operation,
  type Shape,
  type Signature,
} from './operationDefine.js'
export {
  OperationTypeId,
  parts,
  type IdOf,
  type OperationVariance,
  type Parts,
  type Top,
} from './operationTop.js'
export type { ArgValue, Call, CallResult, EnvOfAll, NullOfAll } from './operationCall.js'
export type { Claims, StoredClaims } from './operationClaims.js'
export { compare, describe, validate, type OperationDescription } from './operationSchema.js'
export {
  implement,
  implementations,
  override,
  restrict,
  implementationsMeta,
  type ArgsOf,
  type Implementable,
  type Implementation,
  type NullsOf,
  type ResultOf,
  type ImplementationsMeta,
  type OperationImplementations,
  type RunArgs,
} from './operationImplementations.js'
export {
  derived,
  expandDerived,
  type AnyDerivedOperation,
  type DerivedOperation,
  type OrderedParamSchemas,
} from './operationDerived.js'
