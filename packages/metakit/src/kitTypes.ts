/**
 * Curated utility types for authoring typed DSLs and combinators on MetaKit
 * (re-exported by `@doeixd/metakit/kit`). Type-only: zero runtime bytes.
 */
import type { Expr as ExprType } from './path.js'
import type { EnvOfAll, NullOfAll } from './operationCall.js'
import type { ExprInput } from './ops/core.js'

export type { AddressText } from './address.js'
export type { PartialEnv } from './exprRead.js'
export type { Fn, ParamPaths, ParamSchemas, ParamValues, ReturnCarrier } from './fnTypes.js'
export type { Language } from './language.js'
export type {
  StateOf,
  StateRef,
  StateRefs,
  StatesMachine,
  StateValue,
} from './machineMakeStateTypes.js'
export type {
  AnswerTransitions,
  ArmOf,
  Arms,
  ClientTransitions,
  EmitOf,
  InputOf,
  Machine,
  MessageOf,
  SuppliedOf,
  WireMessageOf,
} from './machineTypes.js'
export type { Claims, StoredClaims } from './operationClaims.js'
export type {
  AnyGenericOperation,
  GenericOperation,
  GenericSignature,
  NotCore,
  Operation,
  Shape,
  Signature,
} from './operationDefine.js'
export type { Top as OperationTop } from './operationTop.js'
export type { EnvOfAll, NullOfAll } from './operationCall.js'
export type {
  ArgsOf,
  Implementable,
  Implementation,
  NullsOf,
  OperationImplementations,
  ResultOf,
  RunArgs,
} from './operationImplementations.js'
export type { EnvOfInput, ExprInput, NullIn, NullOf, ValueOfInput } from './ops/core.js'
export type {
  Accessor,
  AnyPath,
  EnvOf,
  Expr,
  Field,
  Fields,
  Path,
  PathAccessor,
  Read,
  SchemaOf,
  Selector,
  StatePath,
} from './path.js'
export type { Policy, PolicyEnv, RuleOf, Rules } from './policyMake.js'
export type { NoSupplied, Transition, TransitionEnv } from './transitionShape.js'

/** Any expression or plain literal producing `A`, over any environment. */
export type TermInput<A> = ExprInput<never, A>

/** Result of a null-strict combinator over argument tuple `Args` producing `R`. */
export type StrictExpr<Args extends ReadonlyArray<unknown>, R> = ExprType<
  EnvOfAll<Args>,
  R | NullOfAll<Args>
>

export type { EnvOfEach as EnvOfValues, UnionToIntersection } from './ops/core.js'

/**
 * `NoInfer<A>` distributed over a union so a literal argument does not widen `A`
 * while each union member remains discriminable.
 */
export type NoInferEach<A> = A extends unknown ? NoInfer<A> : never
