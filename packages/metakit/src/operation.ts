/**
 * Typed custom operations with checked algebraic claims (`@doeixd/metakit/operation`).
 *
 * An operation is declared once with `Operation.define`: its id, version,
 * argument and result Schemas, null rule and claims. The declaration is a
 * callable function that builds `Expr` nodes and carries its `ForeignOp`
 * descriptor. Evaluation checks arguments and results against the declared
 * Schemas so every claim's domain is enforced at run time.
 */
export {
  compare,
  define,
  describe,
  type AnyOperation,
  type Claims,
  type EnvOfAll,
  type NotCore,
  type NullOfAll,
  type Operation,
  type OperationDescription,
} from './operationDefine.js'
export {
  IMPLEMENTATIONS_META,
  implement,
  implementations,
  implementationsMeta,
  type Implementation,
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
