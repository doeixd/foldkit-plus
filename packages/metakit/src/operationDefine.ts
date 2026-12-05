/**
 * `Operation.define` and the declaration types: the claims typed by a
 * signature (`@doeixd/metakit/operation`). Defining checks only what costs
 * nothing; `Operation.validate` (`operationSchema.ts`) walks the Schemas.
 */
import { Result, Schema, SchemaAST } from 'effect'
import * as Node from './node.js'
import { toNode, wrap, type ExprInput, type NullOf } from './build.js'
import type { Expr } from './path.js'

type CorePrefix = (typeof Node.RESERVED_PREFIXES)[number]

/**
 * Rejects ids starting with any core operator prefix (`bool.`, `num.`, …). The
 * refusal is an object naming the rule, since a sentence intersected with the
 * id's own literal would reduce to `never` and say nothing.
 */
export type NotCore<Id extends string> = Id extends `${CorePrefix}${string}`
  ? { readonly 'an id must not start with a core prefix': CorePrefix }
  : unknown

/** Intersects the environments of each argument left to right; literals add none. */
export type EnvOfAll<Args extends ReadonlyArray<unknown>, Acc = unknown> = Args extends readonly [
  infer Head,
  ...infer Tail,
]
  ? EnvOfAll<Tail, Head extends Expr<infer E, unknown> ? (unknown extends Acc ? E : Acc & E) : Acc>
  : Acc

/**
 * `Yes` where `Args` is two arguments and they and `R` hold one type, else `No`.
 * One conditional, checking the three types round a cycle, so it resolves
 * while a Schema is still a type parameter (a nested one does not, and a
 * claim of a generic operation could not be stated).
 */
type WhenBinary<
  Args extends ReadonlyArray<Schema.Top>,
  R extends Schema.Top,
  Yes,
  No,
> = Args extends readonly [infer A extends Schema.Top, infer B extends Schema.Top]
  ? [A['Type'], B['Type'], R['Type']] extends [B['Type'], R['Type'], A['Type']]
    ? Yes
    : No
  : No

/** `Yes` where `Args` is one argument holding `R`'s type, else `No`; one conditional, as `WhenBinary`. */
type WhenUnary<
  Args extends ReadonlyArray<Schema.Top>,
  R extends Schema.Top,
  Yes,
  No,
> = Args extends readonly [infer A extends Schema.Top]
  ? [A['Type'], R['Type']] extends [R['Type'], A['Type']]
    ? Yes
    : No
  : No

type MonotoneTuple<Args extends ReadonlyArray<Schema.Top>> = {
  readonly [K in keyof Args]: Node.MonotoneDirection
}

/**
 * Algebraic claims typed by the operation's signature. A claim that does not
 * fit the signature resolves to a human-readable sentence rather than `never`.
 * Each claim is one flat conditional, so the claims of a generic operation
 * (`over`) are checked while its Schemas are type parameters.
 */
export type Claims<Args extends ReadonlyArray<Schema.Top>, R extends Schema.Top> = {
  readonly identity?: WhenBinary<
    Args,
    R,
    { readonly value: Schema.Schema.Type<R>; readonly side: Node.ClaimSide },
    'identity needs two arguments of one Schema and a result of that Schema'
  >
  readonly absorbing?: WhenBinary<
    Args,
    R,
    {
      readonly value: Schema.Schema.Type<R>
      readonly result: Schema.Schema.Type<R>
      readonly side: Node.ClaimSide
    },
    'absorbing needs two arguments of one Schema and a result of that Schema'
  >
  readonly idempotent?: WhenBinary<
    Args,
    R,
    true,
    WhenUnary<
      Args,
      R,
      true,
      'idempotent needs one or two arguments of one Schema and a result of that Schema'
    >
  >
  readonly commutative?: WhenBinary<
    Args,
    R,
    true,
    'commutative needs two arguments of one Schema and a result of that Schema'
  >
  readonly associative?: WhenBinary<
    Args,
    R,
    true | { readonly unlessRefused: true },
    'associative needs two arguments of one Schema and a result of that Schema'
  >
  readonly invertible?: Args extends readonly [
    infer A extends Schema.Top,
    infer B extends Schema.Top,
  ]
    ? {
        readonly inverse:
          | WhenBinary<Args, R, 'self', never>
          | Operation<string, number, readonly [R, B], A, 'strict' | 'own', object>
      }
    : 'invertible needs two arguments (A, B) => R'
  readonly monotone?: MonotoneTuple<Args>
  /** Never throws or returns a `Refusal` when given non-refused arguments matching its Schemas. */
  readonly total?: true
}

/**
 * The claims as a descriptor stores them: as stated, but an `invertible`
 * claim's inverse operation held as its descriptor, which is what an
 * expression tree and every reader of claims carry.
 */
export type StoredClaims<C> = {
  readonly [K in keyof C]: K extends 'invertible'
    ? C[K] extends { readonly inverse: infer I }
      ? { readonly inverse: I extends AnyOperation ? I['descriptor'] : I }
      : C[K]
    : C[K]
}

/** `null` when any argument in `Args` may be `null`, else `never`. */
export type NullOfAll<Args extends ReadonlyArray<unknown>> = Args extends readonly [
  infer Head,
  ...infer Tail,
]
  ? NullOf<Head> | NullOfAll<Tail>
  : never

/** What a call of an operation over `Args` takes: per argument, an expression or value of its Schema, or null. */
type Inputs<Args extends ReadonlyArray<Schema.Top>> = {
  readonly [K in keyof Args]: Args[K] extends Schema.Top
    ? ExprInput<never, Schema.Schema.Type<Args[K]> | null>
    : never
}

/** What a call given `A` gives: the result's type, and null where the null rule lets one through. */
type Called<
  A extends ReadonlyArray<unknown>,
  R extends Schema.Top,
  N extends 'strict' | 'own',
> = Expr<
  EnvOfAll<A>,
  N extends 'strict' ? Schema.Schema.Type<R> | NullOfAll<A> : Schema.Schema.Type<R> | null
>

/** The descriptor a declared operation carries into expression trees. */
type Descriptor<
  Id extends string,
  V extends number,
  Args extends ReadonlyArray<Schema.Top>,
  R extends Schema.Top,
  N extends 'strict' | 'own',
  C extends object,
> = Node.ForeignOp & {
  readonly id: Id
  readonly version: V
  readonly args: Args
  readonly result: R
  readonly nulls: N
  readonly claims: StoredClaims<C>
}

/** A declared custom operation: callable to build `Expr` calls, plus its `ForeignOp` descriptor. */
export interface Operation<
  Id extends string,
  V extends number,
  Args extends ReadonlyArray<Schema.Top>,
  R extends Schema.Top,
  N extends 'strict' | 'own',
  C extends object = {},
> {
  <const A extends Inputs<Args>>(...args: A): Called<A, R, N>
  readonly descriptor: Descriptor<Id, V, Args, R, N, C>
}

/** Any declared `Operation`, regardless of id, version, arity, null rule or claims. */
export type AnyOperation = {
  readonly descriptor: Node.ForeignOp & {
    readonly args: ReadonlyArray<Schema.Top>
    readonly result: Schema.Top
  }
}

/** What a declaration states: its id, version, Schemas, null rule and claims. */
export interface Signature<
  Id extends string,
  V extends number,
  Args extends ReadonlyArray<Schema.Top>,
  R extends Schema.Top,
  N extends 'strict' | 'own',
  C extends object,
> {
  readonly id: Id & NotCore<Id>
  readonly version?: V
  readonly args: Args
  readonly returns: R
  readonly nulls?: N
  readonly claims?: C
}

/** What a generic operation's `over` gives for its Schemas: the signature and claims of the operation at them. */
export interface Shape<Args extends ReadonlyArray<Schema.Top>, R extends Schema.Top, C> {
  readonly args: Args
  readonly returns: R
  readonly claims?: C
}

/** What a generic declaration states: its id, version and null rule, and `over`, its signature as a function of Schemas. */
export interface GenericSignature<
  Id extends string,
  V extends number,
  P extends ReadonlyArray<Schema.Top>,
  Args extends ReadonlyArray<Schema.Top>,
  R extends Schema.Top,
  N extends 'strict' | 'own',
  C extends object,
> {
  readonly id: Id & NotCore<Id>
  readonly version?: V
  readonly nulls?: N
  readonly over: (...schemas: P) => Shape<Args, R, C>
}

/**
 * An operation generic in Schemas: called with Schemas, it gives the operation
 * at them. It is a bare function type, since TypeScript keeps `over`'s own type
 * parameters only through one.
 */
export type GenericOperation<
  P extends ReadonlyArray<Schema.Top>,
  Id extends string,
  V extends number,
  Args extends ReadonlyArray<Schema.Top>,
  R extends Schema.Top,
  N extends 'strict' | 'own',
  C extends object,
> = (...schemas: P) => Operation<Id, V, Args, R, N, C>

/** Any generic operation, whatever its Schema parameters. */
export type AnyGenericOperation = (...schemas: never) => AnyOperation

/**
 * Declare a typed custom operation with Schemas and algebraic claims.
 *
 * Returns a callable function that builds `Call` expressions, with `.descriptor`
 * holding the `ForeignOp` carried in expression trees. `version` is 1 when omitted;
 * a changed meaning takes a new one. It refuses an id or version it cannot carry;
 * `Operation.validate` refuses a Schema an operation cannot take or a claim
 * outside its Schemas, and `Language.make` and `Conformance` call it.
 *
 * Given `over` in place of `args`, `returns` and `claims`, the operation is
 * generic: `over` is written inline, a function from Schemas to the signature
 * and claims, and the result is a function from Schemas to the operation at
 * them (`larger(Qty)`). Every instantiation is the same operation, `id@version`:
 * one implementation and one SQL lowering serve them all, while each checks
 * its own Schemas, carries its own claims and has its own signature hash.
 * One Schema value gives one operation value.
 */
export function define<
  const Id extends string,
  P extends ReadonlyArray<Schema.Top>,
  const Args extends ReadonlyArray<Schema.Top>,
  R extends Schema.Top,
  const V extends number = 1,
  const N extends 'strict' | 'own' = 'strict',
  const C extends Claims<Args, R> = {},
>(spec: GenericSignature<Id, V, P, Args, R, N, C>): GenericOperation<P, Id, V, Args, R, N, C>
export function define<
  const Id extends string,
  const Args extends ReadonlyArray<Schema.Top>,
  R extends Schema.Top,
  const V extends number = 1,
  const N extends 'strict' | 'own' = 'strict',
  const C extends Claims<Args, R> = {},
>(spec: Signature<Id, V, Args, R, N, C>): Operation<Id, V, Args, R, N, C>
export function define<
  const Id extends string,
  P extends ReadonlyArray<Schema.Top>,
  const Args extends ReadonlyArray<Schema.Top>,
  R extends Schema.Top,
  const V extends number = 1,
  const N extends 'strict' | 'own' = 'strict',
  const C extends Claims<Args, R> = {},
>(spec: Misstated<Id, V, P, Args, R, N, C>): (...schemas: P) => never
export function define(
  spec: AnySignature | AnyGenericSignature,
): AnyOperation | ((...schemas: ReadonlyArray<Schema.Top>) => AnyOperation) {
  if (!('over' in spec)) return declare(spec, {})
  if ('args' in spec || 'returns' in spec || 'claims' in spec) {
    throw new Error(
      `[metakit] Operation.define: "${spec.id}" gives both over and a fixed signature; give args and returns, or over, which returns the claims with them.`,
    )
  }
  return generic(spec)
}

/**
 * The last overload of `define`, which no correct definition reaches. TypeScript
 * reports a call no overload takes against the last one, so this one holds
 * both forms' fields and puts each mistake on its own line: a claim, an id or a
 * Schema in either form, or (`over` missing) a definition that gives neither.
 */
interface Misstated<
  Id extends string,
  V extends number,
  P extends ReadonlyArray<Schema.Top>,
  Args extends ReadonlyArray<Schema.Top>,
  R extends Schema.Top,
  N extends 'strict' | 'own',
  C extends object,
> {
  readonly id: Id & NotCore<Id>
  readonly version?: V
  readonly nulls?: N
  readonly args?: Args
  readonly returns?: R
  readonly claims?: C
  readonly over: ((...schemas: P) => Shape<Args, R, C>) | undefined
}

type AnySignature = Signature<
  string,
  number,
  ReadonlyArray<Schema.Top>,
  Schema.Top,
  'strict' | 'own',
  Claims<ReadonlyArray<Schema.Top>, Schema.Top>
>

/** A definition with `over`, as `define` reads it at run time: possibly misstated, which it refuses. */
type AnyGenericSignature = Misstated<
  string,
  number,
  ReadonlyArray<Schema.Top>,
  ReadonlyArray<Schema.Top>,
  Schema.Top,
  'strict' | 'own',
  Claims<ReadonlyArray<Schema.Top>, Schema.Top>
>

/** The id and version of a generic operation, which every instantiation shares. */
interface GenericHead {
  readonly id: string
  readonly version: number
}

// state: each generic operation's id and version, read by `implement` and `lowering`; it dies with the generic.
const generics = new WeakMap<AnyGenericOperation, GenericHead>()
// state: the generic each instantiation was made by, read by `Language`; it dies with the descriptor.
const instantiations = new WeakMap<Node.ForeignOp, AnyGenericOperation>()

/** The id and version a generic operation's instantiations share, or none for a function `define` did not make. */
export const genericHead = (op: AnyGenericOperation): GenericHead | undefined => generics.get(op)

/** The generic operation `descriptor` is an instantiation of, or none for an operation declared at fixed Schemas. */
export const genericOf = (descriptor: Node.ForeignOp): AnyGenericOperation | undefined =>
  instantiations.get(descriptor)

/** The instantiations made at one prefix of Schema arguments: the one at exactly them, and the longer ones by the next Schema. */
interface Instances {
  // state: the operation at exactly this prefix, made on first use.
  at?: AnyOperation
  readonly next: WeakMap<Schema.Top, Instances>
}

/**
 * The generic operation of `spec`. Its id and version are checked now; an
 * instantiation runs `over` and `declare` once per tuple of Schema values,
 * kept in a `WeakMap` per position so an unused Schema's operation dies with it.
 */
const generic = (spec: AnyGenericSignature) => {
  const version = checkHead(spec.id, spec.version)
  const { over } = spec
  if (typeof over !== 'function') {
    throw new Error(
      `[metakit] Operation.define: over of "${spec.id}" is ${String(over)}; give a function from Schemas to the signature.`,
    )
  }
  const root: Instances = { next: new WeakMap() }
  const instantiate = (...schemas: ReadonlyArray<Schema.Top>): AnyOperation => {
    let instances = root
    for (const schema of schemas) {
      let next = instances.next.get(schema)
      if (next === undefined) {
        next = { next: new WeakMap() }
        instances.next.set(schema, next)
      }
      instances = next
    }
    if (instances.at !== undefined) return instances.at
    const shape = over(...schemas)
    const op = declare(
      {
        id: spec.id,
        version,
        args: shape.args,
        returns: shape.returns,
        ...(spec.nulls === undefined ? {} : { nulls: spec.nulls }),
        ...(shape.claims === undefined ? {} : { claims: shape.claims }),
      },
      {},
    )
    instantiations.set(op.descriptor, instantiate)
    instances.at = op
    return op
  }
  generics.set(instantiate, { id: spec.id, version })
  return instantiate
}

/** Refuse an id or version an operation cannot carry; the version, 1 when omitted. */
const checkHead = (id: string, given: number | undefined): number => {
  const reserved = Node.RESERVED_PREFIXES.find(prefix => id.startsWith(prefix))
  if (reserved !== undefined) {
    throw new Error(
      `[metakit] Operation.define: "${id}" is under the core prefix "${reserved}"; choose an id outside ${Node.RESERVED_PREFIXES.join(', ')}.`,
    )
  }
  if (id.includes('@')) {
    throw new Error(
      `[metakit] Operation.define: "${id}" contains "@", which separates an operation id from its version; choose an id without "@".`,
    )
  }
  const version = given ?? 1
  if (!Number.isSafeInteger(version) || version < 1) {
    throw new Error(
      `[metakit] Operation.define: the version of "${id}" is ${String(version)}; a version is a positive integer, and a changed meaning takes a new one.`,
    )
  }
  return version
}

/**
 * What a result is, read from the top of its Schema: a number, a boolean or text,
 * or a union of one of those with null. Anything else is a record, which
 * `Operation.validate` checks is one an operation may give.
 */
export const valueKind = (ast: SchemaAST.AST): Node.ValueKind | undefined => {
  if (SchemaAST.isNumber(ast)) return 'number'
  if (SchemaAST.isBoolean(ast)) return 'boolean'
  if (SchemaAST.isString(ast)) return 'text'
  if (SchemaAST.isLiteral(ast)) {
    if (typeof ast.literal === 'number') return 'number'
    if (typeof ast.literal === 'boolean') return 'boolean'
    if (typeof ast.literal === 'string') return 'text'
  }
  if (SchemaAST.isUnion(ast) && ast.types.length > 0) {
    const nonNull = ast.types.filter(member => !SchemaAST.isNull(member))
    if (nonNull.length === 0) return undefined
    const first = valueKind(nonNull[0]!)
    if (first !== undefined && nonNull.every(member => valueKind(member) === first)) {
      return first
    }
  }
  return undefined
}

/** The run-time check of one Schema: Effect's guard, and Effect's issue for a value it refuses. */
const checkOf = (schema: Schema.Top): Node.ForeignSchemaCheck => {
  const decode = Schema.decodeUnknownResult(Schema.toType(schema))
  return {
    is: Schema.is(schema),
    issue: value =>
      Result.match(decode(value), {
        onFailure: ({ message }) => message,
        onSuccess: () => 'admitted',
      }),
  }
}

const freezeClaimValue = <T>(value: T): T => {
  if (value === null || typeof value !== 'object') return value
  // cast: a frozen copy of an array is the array type it copies.
  if (Array.isArray(value)) return Object.freeze(value.map(freezeClaimValue)) as T
  const copy: Record<string, unknown> = {}
  for (const [key, field] of Object.entries(value)) copy[key] = freezeClaimValue(field)
  // cast: a frozen copy of a record has the record's type.
  return Object.freeze(copy) as T
}

/** Claims as a declaration states them, read without their signature's types. */
interface StatedClaims {
  readonly identity?: { readonly value: unknown; readonly side: Node.ClaimSide } | string
  readonly absorbing?:
    | { readonly value: unknown; readonly result: unknown; readonly side: Node.ClaimSide }
    | string
  readonly idempotent?: true | string
  readonly commutative?: true | string
  readonly associative?: true | { readonly unlessRefused: true } | string
  readonly invertible?: { readonly inverse: 'self' | AnyOperation } | string
  readonly monotone?: ReadonlyArray<Node.MonotoneDirection>
  readonly total?: true
}

/** The claims a descriptor carries: frozen, an inverse named by its descriptor. A sentence the types put in place of a claim states none. */
const toForeignClaims = (stated: StatedClaims | undefined): Node.ForeignClaims => {
  if (stated === undefined) return Object.freeze({})
  const { identity, absorbing, idempotent, commutative, associative, invertible, monotone, total } =
    stated
  return Object.freeze({
    ...(identity === undefined || typeof identity === 'string'
      ? {}
      : {
          identity: Object.freeze({ value: freezeClaimValue(identity.value), side: identity.side }),
        }),
    ...(absorbing === undefined || typeof absorbing === 'string'
      ? {}
      : {
          absorbing: Object.freeze({
            value: freezeClaimValue(absorbing.value),
            result: freezeClaimValue(absorbing.result),
            side: absorbing.side,
          }),
        }),
    ...(idempotent === true ? { idempotent } : {}),
    ...(commutative === true ? { commutative } : {}),
    ...(associative === undefined || typeof associative === 'string'
      ? {}
      : {
          associative:
            associative === true
              ? associative
              : Object.freeze({ unlessRefused: associative.unlessRefused }),
        }),
    ...(invertible === undefined || typeof invertible === 'string'
      ? {}
      : {
          invertible: Object.freeze({
            inverse: invertible.inverse === 'self' ? 'self' : invertible.inverse.descriptor,
          }),
        }),
    ...(monotone === undefined ? {} : { monotone: Object.freeze([...monotone]) }),
    ...(total === true ? { total } : {}),
  })
}

/**
 * `define`, with fields the descriptor also carries (`Operation.derived` adds its
 * definition). The checks here cost nothing; the Schema walk is `Operation.validate`.
 */
export const declare = <
  const Id extends string,
  const Args extends ReadonlyArray<Schema.Top>,
  R extends Schema.Top,
  const V extends number,
  const N extends 'strict' | 'own',
  const C extends Claims<Args, R>,
  const X extends object,
>(
  spec: Signature<Id, V, Args, R, N, C>,
  extra: X,
): Operation<Id, V, Args, R, N, C> & { readonly descriptor: X } => {
  const id: string = spec.id
  // cast: an omitted version infers `V` as its default, 1.
  const version = checkHead(id, spec.version) as V
  const claims = toForeignClaims(spec.claims)
  if (claims.monotone !== undefined && claims.monotone.length !== spec.args.length) {
    throw new Error(
      `[metakit] Operation.define: monotone claim of "${id}" has length ${claims.monotone.length}, expected ${spec.args.length} to match args.`,
    )
  }

  const descriptor = Object.freeze({
    _tag: 'Foreign' as const,
    id: spec.id,
    version,
    returns: valueKind(spec.returns.ast) ?? 'object',
    // cast: an omitted null rule infers `N` as its default, 'strict'.
    nulls: (spec.nulls ?? 'strict') as N,
    args: spec.args,
    result: spec.returns,
    checkArgs: spec.args.map(checkOf),
    checkResult: checkOf(spec.returns),
    // cast: `toForeignClaims` stores what `C` states, an inverse as its descriptor, which `StoredClaims` says; a generic body cannot relate the two.
    claims: claims as Node.ForeignClaims & StoredClaims<C>,
    ...extra,
  })

  const build = <const A extends Inputs<Args>>(...args: A): Called<A, R, N> => {
    if (args.length !== descriptor.args.length) {
      throw new Error(
        `[metakit] ${Node.foreignName(descriptor)} expects ${descriptor.args.length} arguments, got ${args.length}`,
      )
    }
    return wrap(Node.Call({ op: descriptor, args: args.map(toNode) }))
  }
  return Object.assign(build, { descriptor })
}
