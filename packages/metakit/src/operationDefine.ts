/**
 * `Operation.define` and the declaration types: the claims typed by a
 * signature, `describe` and `compare` (`@doeixd/metakit/operation`).
 */
import { Equal, Option, Schema } from 'effect'
import * as Node from './node.js'
import { toNode, wrap, type ExprInput, type NullOf } from './build.js'
import type { Expr } from './path.js'
import {
  describeSchema,
  resultKind,
  scalarArgument,
  storedSchema,
  toForeignClaims,
  unsupportedSchema,
} from './operationSchema.js'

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

/** A declared custom operation: callable to build `Expr` calls, plus its `ForeignOp` descriptor. */
export interface Operation<
  Id extends string,
  V extends number,
  Args extends ReadonlyArray<Schema.Top>,
  R extends Schema.Top,
  N extends 'strict' | 'own',
  C extends object = {},
> {
  <
    const A extends {
      readonly [K in keyof Args]: Args[K] extends Schema.Top
        ? ExprInput<never, Schema.Schema.Type<Args[K]> | null>
        : never
    },
  >(
    ...args: A
  ): Expr<
    EnvOfAll<A>,
    N extends 'strict' ? Schema.Schema.Type<R> | NullOfAll<A> : Schema.Schema.Type<R> | null
  >
  readonly descriptor: Node.ForeignOp & {
    readonly id: Id
    readonly version: V
    readonly args: Args
    readonly result: R
    readonly nulls: N
    readonly claims: C
  }
}

/** Any declared `Operation`, regardless of id, version, arity, null rule or claims. */
export type AnyOperation = {
  readonly descriptor: Node.ForeignOp & {
    readonly args: ReadonlyArray<Schema.Top>
    readonly result: Schema.Top
  }
}

/**
 * Declare a typed custom operation with Schemas and algebraic claims.
 *
 * Returns a callable function that builds `Call` expressions, with `.descriptor`
 * holding the `ForeignOp` carried in expression trees. `version` is 1 when omitted;
 * a changed meaning takes a new one.
 */
export const define = <
  const Id extends string,
  const Args extends ReadonlyArray<Schema.Top>,
  R extends Schema.Top,
  const V extends number = 1,
  const N extends 'strict' | 'own' = 'strict',
  const C extends Claims<Args, R> = {},
>(spec: {
  readonly id: Id & NotCore<Id>
  readonly version?: V
  readonly args: Args
  readonly returns: R
  readonly nulls?: N
  readonly claims?: C
}): Operation<Id, V, Args, R, N, C> => declare(spec, undefined)

/** `O`, whose descriptor carries the definition `D` where one is given. */
type Declared<O extends AnyOperation, D> = D extends Node.ForeignDefinition
  ? O & { readonly descriptor: O['descriptor'] & { readonly definition: D } }
  : O

/** `define`, with the definition a derived operation's descriptor carries (`Operation.derived`). */
export const declare = <
  const Id extends string,
  const Args extends ReadonlyArray<Schema.Top>,
  R extends Schema.Top,
  const V extends number = 1,
  const N extends 'strict' | 'own' = 'strict',
  const C extends Claims<Args, R> = {},
  const D extends Node.ForeignDefinition | undefined = undefined,
>(
  spec: {
    readonly id: Id & NotCore<Id>
    readonly version?: V
    readonly args: Args
    readonly returns: R
    readonly nulls?: N
    readonly claims?: C
  },
  definition: D,
): Declared<Operation<Id, V, Args, R, N, C>, D> => {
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
  for (let index = 0; index < spec.args.length; index++) {
    const argument = spec.args[index]!
    const label = `argument ${index + 1}`
    if (!scalarArgument(storedSchema(argument, id, label))) unsupportedSchema(argument, id, label)
  }
  const returns = resultKind(spec.returns, id)

  const checkArgs: ReadonlyArray<Node.ForeignSchemaCheck> = spec.args.map(arg => ({
    is: Schema.is(arg),
    describe: describeSchema(arg),
  }))
  const checkResult: Node.ForeignSchemaCheck = {
    is: Schema.is(spec.returns),
    describe: describeSchema(spec.returns),
  }

  const claims = toForeignClaims(spec.claims as Record<string, unknown> | undefined)
  const firstArgCheck = checkArgs[0]
  const secondArgCheck = checkArgs[1]
  if (claims.identity !== undefined) {
    const { value, side } = claims.identity
    if (side !== 'right' && firstArgCheck !== undefined && !firstArgCheck.is(value)) {
      throw new Error(
        `[metakit] Operation.define: the identity of "${id}" is ${String(value)}, which its first argument Schema does not admit (${firstArgCheck.describe}).`,
      )
    }
    if (side !== 'left' && secondArgCheck !== undefined && !secondArgCheck.is(value)) {
      throw new Error(
        `[metakit] Operation.define: the identity of "${id}" is ${String(value)}, which its second argument Schema does not admit (${secondArgCheck.describe}).`,
      )
    }
    if (side === 'both' && !checkResult.is(value)) {
      throw new Error(
        `[metakit] Operation.define: the identity of "${id}" is ${String(value)}, which its result Schema does not admit (${checkResult.describe}).`,
      )
    }
  }
  if (claims.absorbing !== undefined) {
    const { value, result, side } = claims.absorbing
    if (side !== 'right' && firstArgCheck !== undefined && !firstArgCheck.is(value)) {
      throw new Error(
        `[metakit] Operation.define: the absorbing value of "${id}" is ${String(value)}, which its first argument Schema does not admit (${firstArgCheck.describe}).`,
      )
    }
    if (side !== 'left' && secondArgCheck !== undefined && !secondArgCheck.is(value)) {
      throw new Error(
        `[metakit] Operation.define: the absorbing value of "${id}" is ${String(value)}, which its second argument Schema does not admit (${secondArgCheck.describe}).`,
      )
    }
    if (!checkResult.is(result)) {
      throw new Error(
        `[metakit] Operation.define: the absorbing result of "${id}" is ${String(result)}, which its result Schema does not admit (${checkResult.describe}).`,
      )
    }
  }
  if (claims.monotone !== undefined && claims.monotone.length !== spec.args.length) {
    throw new Error(
      `[metakit] Operation.define: monotone claim of "${id}" has length ${claims.monotone.length}, expected ${spec.args.length} to match args.`,
    )
  }

  const descriptor: Node.ForeignOp & {
    readonly id: Id
    readonly version: V
    readonly args: Args
    readonly result: R
    readonly nulls: N
    readonly claims: C
  } = Object.freeze({
    _tag: 'Foreign',
    id: spec.id,
    version,
    returns,
    nulls: (spec.nulls ?? 'strict') as N,
    args: spec.args,
    result: spec.returns,
    checkArgs,
    checkResult,
    claims: claims as Node.ForeignClaims & C,
    ...(definition === undefined ? {} : { definition }),
  })

  const build = ((...args: ReadonlyArray<ExprInput<never, unknown>>) => {
    if (args.length !== descriptor.args.length) {
      throw new Error(
        `[metakit] ${Node.foreignName(descriptor)} expects ${descriptor.args.length} arguments, got ${args.length}`,
      )
    }
    return wrap(Node.Call({ op: descriptor, args: args.map(toNode) }))
  }) as Declared<Operation<Id, V, Args, R, N, C>, D>
  Object.defineProperty(build, 'descriptor', {
    value: descriptor,
    enumerable: true,
    writable: false,
  })
  return build
}

/** Portable JSON-compatible description of a declared operation for cross-boundary comparison. */
export interface OperationDescription {
  readonly id: string
  readonly version: number
  readonly returns: Node.ForeignOp['returns']
  readonly nulls: 'strict' | 'own'
  readonly args: ReadonlyArray<string>
  readonly result: string
  readonly claims: {
    readonly identity?: { readonly value: unknown; readonly side: Node.ClaimSide }
    readonly absorbing?: {
      readonly value: unknown
      readonly result: unknown
      readonly side: Node.ClaimSide
    }
    readonly idempotent?: true
    readonly commutative?: true
    readonly associative?: true | { readonly unlessRefused: true }
    readonly invertible?: { readonly inverse: string }
    readonly monotone?: ReadonlyArray<Node.MonotoneDirection>
    readonly total?: true
  }
}

/** Build a serializable description of `op` for comparing client and server declarations. */
export const describe = (op: AnyOperation): OperationDescription => {
  const { descriptor } = op
  const { claims } = descriptor
  return {
    id: descriptor.id,
    version: descriptor.version,
    returns: descriptor.returns,
    nulls: descriptor.nulls,
    args: descriptor.args.map(describeSchema),
    result: describeSchema(descriptor.result),
    claims: {
      ...(claims.identity !== undefined ? { identity: claims.identity } : {}),
      ...(claims.absorbing !== undefined ? { absorbing: claims.absorbing } : {}),
      ...(claims.idempotent === true ? { idempotent: true } : {}),
      ...(claims.commutative === true ? { commutative: true } : {}),
      ...(claims.associative !== undefined ? { associative: claims.associative } : {}),
      ...(claims.invertible !== undefined
        ? {
            invertible: {
              inverse:
                claims.invertible.inverse === 'self'
                  ? 'self'
                  : Node.foreignName(claims.invertible.inverse),
            },
          }
        : {}),
      ...(claims.monotone !== undefined ? { monotone: claims.monotone } : {}),
      ...(claims.total === true ? { total: true } : {}),
    },
  }
}

const canonicalJson = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (typeof value === 'object' && value !== null) {
    const record = value as Record<string, unknown>
    const keys = Object.keys(record).sort()
    const entries: Array<string> = []
    for (const k of keys) {
      if (record[k] !== undefined) entries.push(`${JSON.stringify(k)}:${canonicalJson(record[k])}`)
    }
    return `{${entries.join(',')}}`
  }
  return JSON.stringify(value)
}

/**
 * Compare two operation descriptions of one `id@version`. Returns `Option.none()`
 * when they match, or the first difference (`args`, `result`, `nulls`, `claims`).
 */
export const compare = (
  local: OperationDescription,
  remote: OperationDescription,
): Option.Option<string> => {
  if (local.id !== remote.id || local.version !== remote.version) {
    return Option.some(
      `operation identity differs (${local.id}@${local.version} vs ${remote.id}@${remote.version})`,
    )
  }
  if (local.nulls !== remote.nulls) return Option.some('null rules differ')
  if (local.returns !== remote.returns || local.result !== remote.result) {
    return Option.some('result Schema differs')
  }
  if (!Equal.equals(local.args, remote.args)) return Option.some('argument Schemas differ')
  if (canonicalJson(local.claims) !== canonicalJson(remote.claims)) {
    return Option.some('claims differ')
  }
  return Option.none()
}
