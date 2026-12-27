/**
 * The types and errors of `@doeixd/metakit/fn`: parameter Schemas and their value records,
 * `FnSpec`, `Fn`, obligations, and the two errors a function raises.
 */
import { Data } from 'effect'
import type { Option, Pipeable, Result, Schema, Types } from 'effect'
import type * as Expr from './expr.js'
import type { Node } from './node.js'
import type { EnvOfEach, ExprInput } from './ops/core.js'
import type * as Path from './path.js'
import type { Expr as ExprType, PathAccessor, SchemaOf } from './path.js'

/** A record mapping parameter names to Effect Schemas. */
export type ParamSchemas = Readonly<Record<string, SchemaOf>>

type OptionalTypeKeys<P extends ParamSchemas> = {
  [K in keyof P]: P[K] extends { readonly '~type.optionality': 'optional' } ? K : never
}[keyof P]

type OptionalEncodedKeys<P extends ParamSchemas> = {
  [K in keyof P]: P[K] extends { readonly '~encoded.optionality': 'optional' } ? K : never
}[keyof P]

/** Runtime value record for parameter schemas `P`. */
export type ParamValues<P extends ParamSchemas> = [OptionalTypeKeys<P>] extends [never]
  ? { readonly [K in keyof P]: P[K]['Type'] }
  : { readonly [K in Exclude<keyof P, OptionalTypeKeys<P>>]: P[K]['Type'] } & {
      readonly [K in OptionalTypeKeys<P>]?: P[K]['Type']
    }

/** Path accessors passed to `body` and `where` builders. */
export type ParamPaths<P extends ParamSchemas> = {
  readonly [K in keyof P]: PathAccessor<ParamValues<P>, P[K]['Type']>
}

/** Argument inputs accepted when calling a `Fn` symbolically inside an expression. */
export type ArgInputs<P extends ParamSchemas> = [OptionalTypeKeys<P>] extends [never]
  ? {
      readonly [K in keyof P]: ExprInput<never, Path.Read<P[K]['Type']>>
    }
  : {
      readonly [K in Exclude<keyof P, OptionalTypeKeys<P>>]: ExprInput<
        never,
        Path.Read<P[K]['Type']>
      >
    } & {
      readonly [K in OptionalTypeKeys<P>]?: ExprInput<never, Path.Read<P[K]['Type']>>
    }

export type GuardedArgInputs<P extends ParamSchemas> = [OptionalEncodedKeys<P>] extends [never]
  ? {
      readonly [K in keyof P]: ExprType<never, Path.Read<P[K]['Type']>> | P[K]['Encoded']
    }
  : {
      readonly [K in Exclude<keyof P, OptionalEncodedKeys<P>>]:
        | ExprType<never, Path.Read<P[K]['Type']>>
        | P[K]['Encoded']
    } & {
      readonly [K in OptionalEncodedKeys<P>]?:
        | ExprType<never, Path.Read<P[K]['Type']>>
        | P[K]['Encoded']
    }

/** Expressions for every parameter. Pass `Expr.lit(null)` for an absent optional parameter. */
export type DeferredArgs<P extends ParamSchemas> = Readonly<
  Record<keyof P & string, ExprType<never, unknown>>
>

/** Merged environment of all symbolic argument expressions passed to a `Fn` call. */
export type MergedArgEnv<Args extends Readonly<Record<string, unknown>>> = EnvOfEach<
  Args[keyof Args]
>

/** Environment available inside `Fn.ensures`: `{ params, result }`. */
export interface EnsuresEnv<P extends ParamSchemas, R> {
  readonly params: ParamValues<P>
  readonly result: R
}

/** Path accessors passed to `Fn.ensures`. */
export interface EnsuresPaths<P extends ParamSchemas, R> {
  readonly params: PathAccessor<EnsuresEnv<P, R>, ParamValues<P>>
  readonly result: PathAccessor<EnsuresEnv<P, R>, R>
}

/**
 * Underlying carrier type accepted when a body or argument feeds a declared
 * Schema type `R`:
 * - Rejects disjoint types (`number` vs `string`) and silent `null` stripping
 *   (`number | null` cannot satisfy `number`).
 * - Rejects widening arbitrary `string`/`number` into literal unions (`'a' | 'b'`).
 * - Allows branded primitives (e.g. `Money<'USD'>` = `number & Brand<...>`) to
 *   accept their underlying primitive carrier (`number`), which `runChecked` and
 *   `Prove.fn` then validate against the Schema.
 * - Takes a record, a list, an absence or an `Option` as a term reads it, too:
 *   a declared result is a place, which stores what it is given as its Schema says.
 */
export type ReturnCarrier<R> = R extends number
  ? [Exclude<keyof R, keyof number>] extends [never]
    ? R
    : number
  : R extends string
    ? [Exclude<keyof R, keyof string>] extends [never]
      ? R
      : string
    : R extends boolean
      ? [Exclude<keyof R, keyof boolean>] extends [never]
        ? R
        : boolean
      : R | Path.Read<R>

/**
 * Scoped intermediate contract obligation preserved across `Fn` composition
 * (`compose`, `map`, `not`, `and`, `or`, `ifElse`, `partial`, `contramap`).
 *
 * Checked by `Fn.runChecked` (evaluating `expr` once when active) and proved
 * by `Prove.fn` under the path guard `when` (if present).
 */
export interface FnObligation<Env> {
  readonly kind: 'param' | 'return'
  readonly label: string
  /** Optional path guard: obligation applies only when `when` evaluates to `true`. */
  readonly when: Option.Option<ExprType<Env, boolean | null>>
  /** Intermediate expression whose value is validated. */
  readonly expr: ExprType<Env, unknown>
  /** Optional Schema that `expr`'s value must satisfy. */
  readonly schema: Option.Option<Schema.Codec<unknown, unknown, unknown, unknown>>
  /** Postconditions over `{ params: Env, result: unknown }` that must hold for `expr`. */
  readonly ensures: ReadonlyArray<
    ExprType<{ readonly params: Env; readonly result: unknown }, boolean | null>
  >
}

/** Error returned by `Fn.runChecked` when a contract boundary fails at runtime. */
export class FnContractError extends Data.TaggedError('FnContractError')<{
  readonly phase: 'params' | 'where' | 'body' | 'returns' | 'ensures'
  readonly detail: string
  readonly cause?: unknown
}> {
  override get message(): string {
    return `[metakit/fn] ${this.phase} contract failed: ${this.detail}`
  }
}

/** The value a guarded call checks: a parameter, a composed function's obligation, or the result. */
export type GuardSubject = Data.TaggedEnum<{
  Param: { readonly name: string }
  Obligation: { readonly kind: FnObligation<unknown>['kind']; readonly label: string }
  Result: {}
}>

export const GuardSubject = Data.taggedEnum<GuardSubject>()

/** The kind of node a projection could not reach into. */
export type ProjectedFrom = Data.TaggedEnum<{
  /** An operation call: its fields exist only once it is evaluated. */
  Computed: {}
  Opaque: {}
  Fold: {}
}>

export const ProjectedFrom = Data.taggedEnum<ProjectedFrom>()

/** Why a call could not be built: a guard check it cannot state, or an argument it cannot substitute. */
export type Unstated = Data.TaggedEnum<{
  /** A Schema check with no guard condition, at `at` inside `subject`. `id` is the check's representation id when it has one. */
  SchemaCheck: {
    readonly subject: GuardSubject
    readonly at: ReadonlyArray<string>
    readonly id: Option.Option<string>
    readonly describe: string
  }
  /** A field the check reads, at `path` below `subject`, sits inside a node it cannot project. */
  Projection: {
    readonly subject: GuardSubject
    readonly path: ReadonlyArray<string>
    readonly of: ProjectedFrom
  }
  /** The parameter's Schema decodes, and a symbolic argument cannot be decoded at build time. */
  SymbolicDecode: { readonly param: string }
  /** The optional parameter refuses an explicit null, which a symbolic argument cannot tell from absence. */
  ExplicitNull: { readonly param: string }
  /** The body holds an Opaque node, which reads its original environment. */
  OpaqueSubstitution: { readonly name: string }
  /** An `ensures` clause reads all of `params` while an argument is symbolic. */
  WholeParams: {}
}>

export const Unstated = Data.taggedEnum<Unstated>()

const subjectText = (subject: GuardSubject): string =>
  GuardSubject.$match(subject, {
    Param: ({ name }) => `parameter "${name}"`,
    Obligation: ({ kind, label }) => `${kind} obligation "${label}"`,
    Result: () => 'result',
  })

const projectedText = (of: ProjectedFrom): string =>
  ProjectedFrom.$match(of, {
    Computed: () => 'a computed value',
    Opaque: () => 'an Opaque node',
    Fold: () => 'a fold',
  })

const fieldText = (path: ReadonlyArray<string>): string =>
  path.length === 0 ? '' : ` at .${path.join('.')}`

/** A call a function cannot build: a check it cannot state as a guard, or an argument it cannot substitute. Match on `reason` for the cause. */
export class UnstatedGuard extends Data.TaggedError('UnstatedGuard')<{
  readonly reason: Unstated
}> {
  override get message(): string {
    const unguarded =
      'call f.bare(args) for the unguarded body, or Fn.runChecked(f, args) to check a value'
    const sentence = Unstated.$match(this.reason, {
      SchemaCheck: ({ subject, at, describe }) =>
        `${subjectText(subject)}${fieldText(at)}: the guarded call cannot state the Schema check ${describe}; ${unguarded}`,
      Projection: ({ subject, path, of }) =>
        `${subjectText(subject)}: cannot project ".${path.join('.')}" off ${projectedText(of)}; pass a Path or literal`,
      SymbolicDecode: ({ param }) =>
        `parameter "${param}": the guarded call cannot decode a symbolic argument; ${unguarded}`,
      ExplicitNull: ({ param }) =>
        `parameter "${param}": the guarded call cannot tell an explicit null from absence for an optional parameter; ${unguarded}`,
      OpaqueSubstitution: ({ name }) =>
        `cannot substitute arguments into Opaque node "${name}", which reads its original environment; call Fn.run(f, args) or Fn.runChecked(f, args) instead`,
      WholeParams: () =>
        `ensures: the guarded call cannot read all of params with a symbolic argument; ${unguarded}`,
    })
    return `[metakit/fn] ${sentence}.`
  }
}

/** The key of a function's variance record. */
export const FnTypeId: unique symbol = Symbol.for('metakit/Fn') // global: a function built by one copy of the package carries the key another copy's types name

/**
 * What a function holds: its parameter Schemas (`P`) and the type it gives
 * (`R`). The Schemas are held, as an operation's are, so a function whose
 * Schemas are narrower than a field declares still fits it; its call signature
 * checks the arguments.
 */
export interface FnVariance<out P, out R> {
  readonly _P: Types.Covariant<P>
  readonly _R: Types.Covariant<R>
}

/**
 * What `buildFn` writes at `FnTypeId`. The record is read only by the type
 * checker, so the value is `undefined`.
 */
// cast: phantom record: the symbol property exists only in the type, never as a value.
export const fnRecord: never = undefined as never

/** An expression a field of `Top` holds, over any environment. */
interface Clause {
  readonly node: Node
}

/**
 * Any function, as its readers read it (its hashes, the tooling, `Prove.fn`).
 * A function of your own over any function takes `F extends Fn.Top`, reads its
 * parts with `ParamsOf` and `ReturnOf`, and reaches a typed reader through
 * `Fn.parts`.
 */
export interface Top {
  readonly [FnTypeId]: { readonly [K in keyof FnVariance<never, never>]: (_: never) => unknown }
  readonly _tag: 'Fn'
  (args: never): ExprType<never, unknown>
  readonly params: Readonly<Record<string, Schema.Top>>
  readonly returnSchema: Option.Option<Schema.Top>
  readonly whereClauses: ReadonlyArray<Clause>
  readonly obligations: ReadonlyArray<{
    readonly when: Option.Option<Clause>
    readonly expr: Clause
    readonly schema: Option.Option<Schema.Top>
    readonly ensures: ReadonlyArray<Clause>
  }>
  readonly body: Clause
  readonly ensuresClauses: ReadonlyArray<Clause>
}

/** A function's parameter Schemas. Over a union, any member's. */
export type ParamsOf<F extends Top> = [F] extends [
  { readonly [FnTypeId]: { readonly _P: Types.Covariant<infer P extends ParamSchemas> } },
]
  ? P
  : never

/** What a function gives. Over a union, any member's. */
export type ReturnOf<F extends Top> = [F] extends [
  { readonly [FnTypeId]: { readonly _R: Types.Covariant<infer R> } },
]
  ? R
  : never

/** A function typed as `Fn<P, R>`, its parts read back from its record. */
export type Parts<F extends Top> = Fn<ParamsOf<F>, ReturnOf<F>>

/** The function, typed as `Fn<P, R>` with its parts read from its record. An identity. */
export const parts = <F extends Top>(fn: F): Parts<F> =>
  // cast: only `buildFn` writes the record, from the Schemas and body the function holds.
  fn as unknown as Parts<F>

/** What a `Fn` is built from. */
export interface FnParts<P extends ParamSchemas, R> {
  readonly params: P
  readonly paramsSchema: Schema.Struct<P>
  readonly body: ExprType<ParamValues<P>, R>
  readonly whereClauses: ReadonlyArray<ExprType<ParamValues<P>, boolean | null>>
  readonly returnSchema: Option.Option<Schema.Codec<R, unknown, unknown, unknown>>
  readonly ensuresClauses: ReadonlyArray<ExprType<EnsuresEnv<P, R>, boolean | null>>
  readonly obligations: ReadonlyArray<FnObligation<ParamValues<P>>>
}

/**
 * What `.returns(...)` gives besides the function or specification: its own
 * `returns` closed, so a second declaration, which would replace the first
 * Schema unchecked, is a type error on the line that writes it.
 */
export interface ReturnsDeclared {
  readonly returns: never
}

/** `T`, closed to a second `.returns` where `Self` has declared one already. */
export type KeepsDeclared<Self, T> = Self extends ReturnsDeclared ? T & ReturnsDeclared : T

/** Signature-first specification built with `Fn.params(...)` before attaching `.body(...)`. */
export interface FnSpec<P extends ParamSchemas, R = unknown> extends Pipeable.Pipeable {
  readonly _tag: 'FnSpec'
  readonly params: P
  readonly paramsSchema: Schema.Struct<P>
  readonly whereClauses: ReadonlyArray<ExprType<ParamValues<P>, boolean | null>>
  readonly returnSchema: Option.Option<Schema.Codec<R, unknown, unknown, unknown>>
  readonly ensuresClauses: ReadonlyArray<ExprType<EnsuresEnv<P, R>, boolean | null>>
  /** Add a precondition (`where` clause). Stackable. */
  readonly where: (
    buildWhere: (args: ParamPaths<P>) => ExprInput<ParamValues<P>, boolean | null>,
  ) => KeepsDeclared<this, FnSpec<P, R>>
  /** Declare the return Schema for `Prove.fn` and `runChecked`. A second declaration does not compile, and throws. */
  readonly returns: <S extends SchemaOf>(schema: S) => FnSpec<P, S['Type']> & ReturnsDeclared
  /** Add a postcondition (`ensures` clause over `{ params, result }`). Stackable. */
  readonly ensures: (
    buildEnsures: (env: EnsuresPaths<P, R>) => ExprInput<EnsuresEnv<P, R>, boolean | null>,
  ) => KeepsDeclared<this, FnSpec<P, R>>
  /** Attach the body expression, producing a callable `Fn`. */
  readonly body: <Out extends (unknown extends R ? unknown : ReturnCarrier<R>)>(
    buildBody: (args: ParamPaths<P>) => ExprInput<ParamValues<P>, Out>,
  ) => KeepsDeclared<this, Fn<P, unknown extends R ? Out : R>>
}

/**
 * A callable, inspectable, verifiable MetaKit function.
 *
 * - **Symbolic call (`fn(args)`)**: substitutes `args` into `body` under a
 *   refusing guard for the parameter Schemas, `where`, `returns`, and `ensures`.
 *   Pass literal arguments in their encoded form. The call decodes them at
 *   build time and substitutes the decoded values. A missing optional key
 *   reads as null. Building the call throws for a check it cannot express,
 *   including a symbolic argument that needs decoding or a read of all
 *   `params` in `ensures` with any symbolic argument. Use `fn.bare(args)`
 *   for the unguarded substituted body.
 * - **Direct runtime (`Fn.run(fn, args)`)**: runs `Fn.runChecked(fn, args)` and throws
 *   `FnContractError` on contract violation.
 * - **Checked runtime (`Fn.runChecked(fn, args)`)**: validates `params`, `where`,
 *   all scoped intermediate `obligations`, `body`, `returns`, and `ensures`.
 * - **Formal verification (`Prove.fn(fn)`)**: proves well-definedness, all
 *   scoped `obligations`, `returns`, and `ensures` in Z3.
 */
// Not annotated `in out`: that pins `P` and `R` by identity, refusing a function whose parameter Schemas are narrower than a field declares (`Schema.Array` where `Schema.Codec<Grid>` is declared), which the measured variance admits (generateTransitions.ts's GeneratedShapeFn). The record carries the polarity its accessors read.
export interface Fn<P extends ParamSchemas, R> extends Pipeable.Pipeable {
  readonly [FnTypeId]: FnVariance<P, R>
  readonly _tag: 'Fn'
  readonly params: P
  readonly paramsSchema: Schema.Struct<P>
  readonly body: ExprType<ParamValues<P>, R>
  readonly whereClauses: ReadonlyArray<ExprType<ParamValues<P>, boolean | null>>
  readonly returnSchema: Option.Option<Schema.Codec<R, unknown, unknown, unknown>>
  readonly ensuresClauses: ReadonlyArray<ExprType<EnsuresEnv<P, R>, boolean | null>>
  /** Scoped intermediate contract obligations preserved across composition. */
  readonly obligations: ReadonlyArray<FnObligation<ParamValues<P>>>
  /** Accepts encoded literals and symbolic arguments. Builds the guarded body or throws when it cannot express a check. */
  <Args extends GuardedArgInputs<P>>(args: Args): ExprType<MergedArgEnv<Args>, R>
  /** Builds a guarded call over expressions without decoding literals at build time. */
  readonly deferred: <Args extends DeferredArgs<P>>(
    args: Args,
  ) => Result.Result<ExprType<MergedArgEnv<Args>, R>, UnstatedGuard>
  /** Unguarded symbolic call: substitutes argument expressions directly into `body` without contract guards. */
  readonly bare: <Args extends ArgInputs<P>>(
    args: Args,
  ) => ExprType<MergedArgEnv<Args>, ReturnCarrier<R>>
  /** Add a precondition (`where` clause). Stackable. */
  readonly where: (
    buildWhere: (args: ParamPaths<P>) => ExprInput<ParamValues<P>, boolean | null>,
  ) => KeepsDeclared<this, Fn<P, R>>
  /** Declare a return Schema compatible with `R` for `Prove.fn` and `runChecked`. A second declaration throws. */
  // The receiving call must infer this Fn from its declaration, including when it is inline.
  readonly returns: <S extends SchemaOf>(
    schema: [R] extends [ReturnCarrier<S['Type']>] ? S : never,
  ) => NoInfer<Fn<P, S['Type']> & ReturnsDeclared>
  /** Add a postcondition (`ensures` clause over `{ params, result }`). Stackable. */
  readonly ensures: (
    buildEnsures: (env: EnsuresPaths<P, R>) => ExprInput<EnsuresEnv<P, R>, boolean | null>,
  ) => KeepsDeclared<this, Fn<P, R>>
  /** Substituted precondition expression (`true` when no `where` clauses exist). */
  readonly precondition: <Args extends ArgInputs<P>>(
    args: Args,
  ) => ExprType<MergedArgEnv<Args>, boolean | null>
  /** Sequential composition with a single-parameter `Fn`: feeds this function's output into `next`. */
  readonly andThen: <K extends string, S extends SchemaOf, R2, Next = unknown>(
    next: Next &
      Fn<Readonly<Record<K, S>>, R2> &
      ([R] extends [ReturnCarrier<S['Type']>] ? unknown : never),
  ) => KeepsDeclared<Next, Fn<P, R2>>
  /** Partial application: fix a subset of parameters to concrete literals, returning a `Fn` over the rest. */
  readonly partial: <const Fixed extends Partial<ParamValues<P>>>(
    fixed: Fixed,
  ) => KeepsDeclared<this, Fn<Omit<P, keyof Fixed & keyof P>, R>>
  /** Transform this function's output expression while preserving `params` and `where` clauses. */
  readonly map: <R2>(
    transform: (
      result: ExprType<ParamValues<P>, R>,
      params: ParamPaths<P>,
    ) => ExprInput<ParamValues<P>, R2>,
  ) => Fn<P, R2>
}
