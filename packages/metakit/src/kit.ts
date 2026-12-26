/**
 * Browser-safe kit for authoring typed languages and DSLs on MetaKit
 * (`@doeixd/metakit/kit`).
 *
 * Groups the four value-side authoring primitives with zero reader imports:
 * - Typed references (`refs`, `resolve`, `has`, `isRef`, `table`, `lookup`)
 *   whose `PrimaryKey` matches `@doeixd/metakit/address`
 * - Value-carried readers (`readerSlot`, `carry`, `readerOf`, `findReader`,
 *   `hasReader`) so unused readers stay out of bundles
 * - Staged builders (`staged`, `NoCollisions`, `ExactKeys`) for dependency-ordered
 *   definitions with zero-annotation inference
 * - Pipeable combinators (`dual`, `dualLanguage`) and curated DSL utility types
 * - Rewrites every target runs (`Pass.rewrite`, `Pipeline.after`, `Front`,
 *   `Normalize`): a language's own rewrite of its terms, placed after
 *   `Normalize.pass` in a front handed to `Compile`, SQL and the prover
 */
export * as Front from './passes/front.js'
export * as Normalize from './passes/normalize.js'
export * as Pass from './passes/pass.js'
export * as Pipeline from './passes/pipeline.js'
export {
  carry,
  CarrierTypeId,
  findReader,
  hasReader,
  readerOf,
  readerSlot,
  type Carried,
  type ReaderOf,
  type ReaderSlot,
} from './kitCarrier.js'
export {
  has,
  isRef,
  lookup,
  refs,
  RefTypeId,
  resolve,
  table,
  type AnyRef,
  type AnyRefs,
  type Ref,
  type RefDef,
  type RefName,
  type RefOf,
  type RefOwner,
  type Refs,
  type RefTable,
} from './kitRef.js'
export {
  staged,
  type ExactKeys,
  type NoCollisions,
  type StagedBuilder,
  type StagedData,
  type StagedOptions,
  type StagedPlan,
} from './kitStaged.js'
export type {
  Accessor,
  AddressText,
  AnswerTransitions,
  AnyGenericOperation,
  OperationTop,
  AnyPath,
  ArgsOf,
  ArmOf,
  Arms,
  Claims,
  ClientTransitions,
  EmitOf,
  EnvOf,
  EnvOfAll,
  EnvOfInput,
  EnvOfValues,
  Expr,
  ExprInput,
  Field,
  Fields,
  Fn,
  GenericOperation,
  GenericSignature,
  Implementable,
  Implementation,
  InputOf,
  Language,
  Machine,
  MessageOf,
  NoInferEach,
  NoSupplied,
  NotCore,
  NullIn,
  NullOf,
  NullOfAll,
  NullsOf,
  Operation,
  OperationImplementations,
  ParamPaths,
  ParamSchemas,
  ParamValues,
  PartialEnv,
  Path,
  PathAccessor,
  Policy,
  PolicyEnv,
  Read,
  ResultOf,
  ReturnCarrier,
  RuleOf,
  Rules,
  RunArgs,
  SchemaOf,
  Selector,
  Shape,
  Signature,
  StateOf,
  StatePath,
  StateRef,
  StateRefs,
  StatesMachine,
  StateValue,
  StoredClaims,
  StrictExpr,
  SuppliedOf,
  TermInput,
  Transition,
  TransitionEnv,
  UnionToIntersection,
  ValueOfInput,
  WireMessageOf,
} from './kitTypes.js'
export {
  dual,
  dualLanguage,
  type DualBinary0,
  type DualBinary1,
  type DualFamilies,
  type DualTernary0,
} from './syntaxDual.js'
