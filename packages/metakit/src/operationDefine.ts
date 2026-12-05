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

/** Rejects ids starting with any core operator prefix (`bool.`, `num.`, …). */
export type NotCore<Id extends string> = Id extends `${CorePrefix}${string}`
  ? `id must not start with a core prefix (${CorePrefix})`
  : unknown

/** Intersects the environments of each argument left to right; literals add none. */
export type EnvOfAll<Args extends ReadonlyArray<unknown>, Acc = unknown> = Args extends readonly [
  infer Head,
  ...infer Tail,
]
  ? EnvOfAll<Tail, Head extends Expr<infer E, unknown> ? (unknown extends Acc ? E : Acc & E) : Acc>
  : Acc

type SameSchemaType<A extends Schema.Top, B extends Schema.Top> = [A['Type']] extends [B['Type']]
  ? [B['Type']] extends [A['Type']]
    ? true
    : false
  : false

type Binary<Args extends ReadonlyArray<Schema.Top>, R extends Schema.Top> = Args extends readonly [
  infer A extends Schema.Top,
  infer B extends Schema.Top,
]
  ? SameSchemaType<A, B> extends true
    ? SameSchemaType<A, R>
    : false
  : false

type SameType<
  Args extends ReadonlyArray<Schema.Top>,
  R extends Schema.Top,
> = Args extends readonly [infer A extends Schema.Top] ? SameSchemaType<A, R> : Binary<Args, R>

type MonotoneTuple<Args extends ReadonlyArray<Schema.Top>> = {
  readonly [K in keyof Args]: Node.MonotoneDirection
}

/**
 * Algebraic claims typed by the operation's signature. A claim that does not
 * fit the signature resolves to a human-readable sentence rather than `never`.
 */
export type Claims<Args extends ReadonlyArray<Schema.Top>, R extends Schema.Top> = {
  readonly identity?: Binary<Args, R> extends true
    ? { readonly value: Schema.Schema.Type<R>; readonly side: Node.ClaimSide }
    : 'identity needs two arguments of one Schema and a result of that Schema'
  readonly absorbing?: Binary<Args, R> extends true
    ? {
        readonly value: Schema.Schema.Type<R>
        readonly result: Schema.Schema.Type<R>
        readonly side: Node.ClaimSide
      }
    : 'absorbing needs two arguments of one Schema and a result of that Schema'
  readonly idempotent?: SameType<Args, R> extends true
    ? true
    : 'idempotent needs one or two arguments of one Schema and a result of that Schema'
  readonly commutative?: Binary<Args, R> extends true
    ? true
    : 'commutative needs two arguments of one Schema and a result of that Schema'
  readonly associative?: Binary<Args, R> extends true
    ? true | { readonly unlessRefused: true }
    : 'associative needs two arguments of one Schema and a result of that Schema'
  readonly invertible?: Args extends readonly [
    infer A extends Schema.Top,
    infer B extends Schema.Top,
  ]
    ? {
        readonly inverse:
          | (Binary<Args, R> extends true ? 'self' : never)
          | Operation<string, number, readonly [R, B], A, 'strict' | 'own', object>
      }
    : 'invertible needs two arguments (A, B) => R'
  readonly monotone?: MonotoneTuple<Args>
  /** Never throws or returns a `Refusal` when given non-refused arguments matching its Schemas. */
  readonly total?: true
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
  readonly claims: C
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

/**
 * Declare a typed custom operation with Schemas and algebraic claims.
 *
 * Returns a callable function that builds `Call` expressions, with `.descriptor`
 * holding the `ForeignOp` carried in expression trees. `version` is 1 when omitted;
 * a changed meaning takes a new one. It refuses an id or version it cannot carry;
 * `Operation.validate` refuses a Schema an operation cannot take or a claim
 * outside its Schemas, and `Language.make` and `Conformance` call it.
 */
export const define = <
  const Id extends string,
  const Args extends ReadonlyArray<Schema.Top>,
  R extends Schema.Top,
  const V extends number = 1,
  const N extends 'strict' | 'own' = 'strict',
  const C extends Claims<Args, R> = {},
>(
  spec: Signature<Id, V, Args, R, N, C>,
): Operation<Id, V, Args, R, N, C> => declare(spec, {})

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
  // cast: an omitted version infers `V` as its default, 1.
  const version = (spec.version ?? 1) as V
  if (!Number.isSafeInteger(version) || version < 1) {
    throw new Error(
      `[metakit] Operation.define: the version of "${id}" is ${String(version)}; a version is a positive integer, and a changed meaning takes a new one.`,
    )
  }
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
    // cast: the stated claims frozen; an inverse is held as its descriptor where `C` names the operation.
    claims: claims as Node.ForeignClaims & C,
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
