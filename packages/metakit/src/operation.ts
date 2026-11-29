/**
 * Typed custom operations with checked algebraic claims (`@doeixd/metakit/operation`).
 *
 * An operation is declared once with `Operation.define`: its id, version,
 * argument and result Schemas, null rule and claims. The declaration is a
 * callable function that builds `Expr` nodes and carries its `ForeignOp`
 * descriptor. Evaluation checks arguments and results against the declared
 * Schemas so every claim's domain is enforced at run time.
 */
import { Equal, Option, Record, Result, Schema, SchemaAST } from 'effect'
import type { Fn, ParamSchemas, UnstatedGuard } from './fn.js'
import * as Node from './node.js'
import { orOp } from './ops/bool.js'
import { toNode, wrap, type ExprInput, type NullOf } from './build.js'
import type { ForeignImplementation, ForeignImplementations } from './ops/eval.js'
import { cannotRefuse, isFiniteNumber, present } from './ops/kind.js'
import { isNullOp } from './ops/null.js'
import { readsOfNode } from './ops/reads.js'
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

const collectChecks = (check: SchemaAST.Check<unknown>, out: Array<string>): void => {
  const rep = check.annotations?.representation as
    | { readonly id?: string; readonly payload?: Record<string, unknown> }
    | undefined
  if (rep?.id === 'effect/schema/isBetween' && rep.payload !== undefined) {
    out.push(
      `a value between ${String(rep.payload['minimum'])} and ${String(rep.payload['maximum'])}`,
    )
    return
  }
  if (rep?.id === 'effect/schema/isGreaterThanOrEqualTo' && rep.payload !== undefined) {
    out.push(`a value >= ${String(rep.payload['minimum'])}`)
    return
  }
  if (rep?.id === 'effect/schema/isGreaterThan' && rep.payload !== undefined) {
    out.push(`a value > ${String(rep.payload['minimum'])}`)
    return
  }
  if (rep?.id === 'effect/schema/isLessThanOrEqualTo' && rep.payload !== undefined) {
    out.push(`a value <= ${String(rep.payload['maximum'])}`)
    return
  }
  if (rep?.id === 'effect/schema/isLessThan' && rep.payload !== undefined) {
    out.push(`a value < ${String(rep.payload['maximum'])}`)
    return
  }
  if (rep?.id === 'effect/schema/isInt') {
    out.push('an integer')
    return
  }
  if (rep?.id === 'effect/schema/isFinite') {
    out.push('a finite number')
    return
  }
  if (check._tag === 'FilterGroup') {
    for (const inner of check.checks) collectChecks(inner, out)
  }
}

const describeAst = (ast: SchemaAST.AST): string => {
  if (SchemaAST.isUnion(ast)) return ast.types.map(describeAst).join(' | ')
  const checks =
    'checks' in ast
      ? (ast.checks as ReadonlyArray<SchemaAST.Check<unknown>> | undefined)
      : undefined
  if (checks !== undefined) {
    const parts: Array<string> = []
    for (const check of checks) collectChecks(check, parts)
    if (parts.length > 0) return parts.join(', ')
  }
  if (SchemaAST.isNumber(ast)) return 'a number'
  if (SchemaAST.isBoolean(ast)) return 'a boolean'
  if (SchemaAST.isString(ast)) return 'text'
  if (SchemaAST.isNull(ast)) return 'null'
  const id = ast.annotations?.identifier
  if (typeof id === 'string') return `a ${id}`
  return ast._tag
}

const describeSchema = (schema: Schema.Top): string => describeAst(schema.ast)

const encodingName = (ast: SchemaAST.AST): string | undefined => {
  if (ast.encoding === undefined) return undefined
  const id = ast.annotations?.identifier
  return typeof id === 'string' ? id : 'transformed'
}

const scalarKindOf = (ast: SchemaAST.AST): Node.ValueKind | undefined => {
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
    const first = scalarKindOf(nonNull[0]!)
    if (first !== undefined && nonNull.every(member => scalarKindOf(member) === first)) {
      return first
    }
  }
  return undefined
}

const storedSchema = (schema: Schema.Top, id: string, label: string): SchemaAST.AST => {
  const encoded = encodingName(schema.ast)
  if (encoded !== undefined) {
    throw new Error(
      `[metakit] Operation.define: ${label} of "${id}" decodes from another form (${encoded}); declare the Schema of the value as stored, such as Schema.Number.`,
    )
  }
  return schema.ast
}

const unsupportedSchema = (schema: Schema.Top, id: string, label: string): never => {
  throw new Error(
    `[metakit] Operation.define: ${label} of "${id}" holds ${describeSchema(schema)}; an operation takes and gives numbers, booleans and text.`,
  )
}

const scalarArgument = (ast: SchemaAST.AST): boolean =>
  SchemaAST.isUnion(ast)
    ? ast.types.some(member => !SchemaAST.isNull(member)) &&
      ast.types.every(member => SchemaAST.isNull(member) || scalarArgument(member))
    : scalarKindOf(ast) !== undefined

const resultKind = (schema: Schema.Top, id: string): Node.ValueKind => {
  const kind = scalarKindOf(storedSchema(schema, id, 'result'))
  if (kind === undefined) {
    return unsupportedSchema(schema, id, 'result')
  }
  return kind
}

const freezeClaimValue = <T>(value: T): T => {
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return Object.freeze(value.map(freezeClaimValue)) as unknown as T
  const copy: Record<string, unknown> = {}
  for (const key of Object.keys(value)) {
    copy[key] = freezeClaimValue((value as Record<string, unknown>)[key])
  }
  return Object.freeze(copy) as T
}

const toForeignClaims = (raw: Record<string, unknown> | undefined): Node.ForeignClaims => {
  if (raw === undefined) return Object.freeze({})
  const out: {
    identity?: { readonly value: unknown; readonly side: Node.ClaimSide }
    absorbing?: { readonly value: unknown; readonly result: unknown; readonly side: Node.ClaimSide }
    idempotent?: true
    commutative?: true
    associative?: true | { readonly unlessRefused: true }
    invertible?: { readonly inverse: Node.ForeignOp | 'self' }
    monotone?: ReadonlyArray<Node.MonotoneDirection>
    total?: true
  } = {}
  if (raw['identity'] !== undefined) {
    const id = raw['identity'] as { readonly value: unknown; readonly side: Node.ClaimSide }
    out.identity = Object.freeze({ value: freezeClaimValue(id.value), side: id.side })
  }
  if (raw['absorbing'] !== undefined) {
    const abs = raw['absorbing'] as {
      readonly value: unknown
      readonly result: unknown
      readonly side: Node.ClaimSide
    }
    out.absorbing = Object.freeze({
      value: freezeClaimValue(abs.value),
      result: freezeClaimValue(abs.result),
      side: abs.side,
    })
  }
  if (raw['idempotent'] === true) out.idempotent = true
  if (raw['commutative'] === true) out.commutative = true
  if (raw['associative'] !== undefined) {
    const assoc = raw['associative'] as true | { readonly unlessRefused: true }
    out.associative =
      typeof assoc === 'object' ? Object.freeze({ unlessRefused: assoc.unlessRefused }) : assoc
  }
  if (raw['invertible'] !== undefined) {
    const inv = (raw['invertible'] as { readonly inverse: 'self' | AnyOperation }).inverse
    out.invertible = Object.freeze({ inverse: inv === 'self' ? 'self' : inv.descriptor })
  }
  if (raw['monotone'] !== undefined) {
    out.monotone = Object.freeze([...(raw['monotone'] as ReadonlyArray<Node.MonotoneDirection>)])
  }
  if (raw['total'] === true) out.total = true
  return Object.freeze(out)
}

/**
 * Declare a typed custom operation with Schemas and algebraic claims.
 *
 * Returns a callable function that builds `Call` expressions, with `.descriptor`
 * holding the `ForeignOp` carried in expression trees.
 */
export const define = <
  const Id extends string,
  const V extends number,
  const Args extends ReadonlyArray<Schema.Top>,
  R extends Schema.Top,
  const N extends 'strict' | 'own' = 'strict',
  const C extends Claims<Args, R> = {},
>(spec: {
  readonly id: Id & NotCore<Id>
  readonly version: V
  readonly args: Args
  readonly returns: R
  readonly nulls?: N
  readonly claims?: C
}): Operation<Id, V, Args, R, N, C> => {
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
  if (!Number.isSafeInteger(spec.version) || spec.version < 1) {
    throw new Error(
      `[metakit] Operation.define: the version of "${id}" is ${String(spec.version)}; a version is a positive integer, and a changed meaning takes a new one.`,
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
    version: spec.version,
    returns,
    nulls: (spec.nulls ?? 'strict') as N,
    args: spec.args,
    result: spec.returns,
    checkArgs,
    checkResult,
    claims: claims as Node.ForeignClaims & C,
  })

  const build = ((...args: ReadonlyArray<ExprInput<never, unknown>>) => {
    if (args.length !== descriptor.args.length) {
      throw new Error(
        `[metakit] ${Node.foreignName(descriptor)} expects ${descriptor.args.length} arguments, got ${args.length}`,
      )
    }
    return wrap(Node.Call({ op: descriptor, args: args.map(toNode) }))
  }) as Operation<Id, V, Args, R, N, C>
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
  readonly returns: Node.ValueKind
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

/** Argument tuple for `implement`, adding `null` only when `N` is `'own'`. */
export type RunArgs<Args extends ReadonlyArray<Schema.Top>, N extends 'strict' | 'own'> = {
  readonly [K in keyof Args]: Args[K] extends Schema.Top
    ? N extends 'own'
      ? Schema.Schema.Type<Args[K]> | null
      : Schema.Schema.Type<Args[K]>
    : never
}

/** One typed implementation binding an `Operation` to its JavaScript function. */
export interface Implementation<O extends AnyOperation = AnyOperation> {
  readonly op: O
  readonly key: string
  readonly entry: ForeignImplementation
  /** A derived operation's definition-time table, which `implementations` brings along. */
  readonly requires?: ForeignImplementations
}

/**
 * Bind a JavaScript implementation to `op`. Strict operations receive non-null
 * arguments; `nulls: 'own'` operations receive `T | null`. Throw to refuse.
 * For a derived operation, use its own `.implementation`.
 */
export const implement = <
  Id extends string,
  V extends number,
  Args extends ReadonlyArray<Schema.Top>,
  R extends Schema.Top,
  N extends 'strict' | 'own',
  C extends object,
>(
  op: Operation<Id, V, Args, R, N, C> & { readonly implementation?: never },
  run: (...args: RunArgs<Args, N>) => Schema.Schema.Type<R> | null,
): Implementation<Operation<Id, V, Args, R, N, C>> => {
  const key = Node.foreignName(op.descriptor)
  if ('implementation' in op) {
    throw new Error(
      `[metakit] Operation.implement: "${key}" is derived; use the operation's own .implementation.`,
    )
  }
  return {
    op,
    key,
    entry: {
      run: values => run(...(values as unknown as RunArgs<Args, N>)),
    },
  }
}

/** Metadata symbol carried on a table built by `implementations`. */
export const IMPLEMENTATIONS_META = Symbol.for('metakit/operation/implementations') // Either copy can read the metadata on the table it was given. The slot is write-once per table and duplicate id@version bindings throw.

export interface ImplementationsMeta {
  readonly name: string
  readonly entries: ReadonlyMap<string, Implementation>
}

/** A named table of custom operation implementations with explicitly bound keys `K`. */
export type OperationImplementations<K extends string = string> = ForeignImplementations &
  Readonly<Record<K, ForeignImplementation>> & {
    readonly [IMPLEMENTATIONS_META]: ImplementationsMeta
  }

type BindingKey<Op extends AnyOperation> = Op extends AnyOperation
  ? `${Op['descriptor']['id']}@${Op['descriptor']['version']}`
  : never

/**
 * Collect implementations under a `name` (used in reports and obligation names).
 * Refuses two implementations for the same `id@version`. A derived operation's
 * implementation brings along the implementations it was defined with, each
 * under its own key unless the list gives that key, so an interpreter
 * allowlist governs them like any other.
 */
export const implementations = <const List extends ReadonlyArray<Implementation>>(
  name: string,
  ...list: List
): OperationImplementations<BindingKey<List[number]['op']>> => {
  const table: Record<string, ForeignImplementation> = {}
  const entries = new Map<string, Implementation>()
  for (const item of list) {
    if (entries.has(item.key)) {
      throw new Error(
        `[metakit] Operation.implementations: "${item.key}" is implemented twice in "${name}"; pass one implementation per operation and version.`,
      )
    }
    entries.set(item.key, item)
    table[item.key] = item.entry
  }
  // A definition-time table built with `implementations` already holds what
  // its own derived operations brought, so one level reaches every depth.
  const given = new Set(entries.keys())
  for (const item of list) {
    if (item.requires === undefined) continue
    const requiredMeta: ImplementationsMeta | undefined = Object.hasOwn(
      item.requires,
      IMPLEMENTATIONS_META,
    )
      ? (item.requires as OperationImplementations)[IMPLEMENTATIONS_META]
      : undefined
    for (const [key, entry] of Object.entries(item.requires)) {
      if (given.has(key)) continue
      const brought = table[key]
      if (brought !== undefined && brought !== entry) {
        throw new Error(
          `[metakit] Operation.implementations: derived operations in "${name}" were defined with two implementations of "${key}"; pass the one to use in the list.`,
        )
      }
      table[key] = entry
      const implementation = requiredMeta?.entries.get(key)
      if (implementation !== undefined) entries.set(key, implementation)
    }
  }
  Object.defineProperty(table, IMPLEMENTATIONS_META, {
    value: { name, entries } satisfies ImplementationsMeta,
    enumerable: false,
    writable: false,
  })
  return table as OperationImplementations<BindingKey<List[number]['op']>>
}

/** Read the name and entries from an `OperationImplementations` table. */
export const implementationsMeta = (table: OperationImplementations): ImplementationsMeta =>
  table[IMPLEMENTATIONS_META]

// ---------------------------------------------------------------------------
// Derived operations: named Operations backed by a canonical Fn
// ---------------------------------------------------------------------------

/** Positional argument Schema tuple derived from `P` and `Order`. */
export type OrderedParamSchemas<
  P extends ParamSchemas,
  Order extends ReadonlyArray<keyof P & string>,
> = {
  readonly [K in keyof Order]: Order[K] extends keyof P ? P[Order[K]] : never
}

const parameterSchema: unique symbol = Symbol('metakit/operation/parameterSchema')
const positionalOrder: unique symbol = Symbol('metakit/operation/positionalOrder')
const expandDeferred: unique symbol = Symbol('metakit/operation/expandDeferred')

type DeferredExpansion = (args: ReadonlyArray<Node.Node>) => Result.Result<Node.Node, UnstatedGuard>

type ParameterReference<S extends Schema.Top> = { readonly [parameterSchema]: S }
type ParameterReferences<P extends ParamSchemas> = {
  readonly [K in keyof P]: ParameterReference<P[K]>
}
type PositionalReferences<Args extends ReadonlyArray<Schema.Top>> = {
  readonly [K in keyof Args]: ParameterReference<Args[K]>
}

/**
 * A named, versioned `Operation` whose canonical meaning is a `Fn` definition.
 * Preserves operation identity in `Expr` / `Artifact` / `Language`, derives a
 * canonical JS `implementation` automatically, and can be expanded into core
 * primitives via `expandDerived` for SQL, Tier 3, and Z3 readers.
 */
export interface DerivedOperation<
  Id extends string,
  V extends number,
  Args extends ReadonlyArray<Schema.Top>,
  R extends Schema.Top,
  N extends 'strict' | 'own',
  C extends object,
  P extends ParamSchemas,
  FR,
> extends Operation<Id, V, Args, R, N, C> {
  readonly definition: Fn<P, FR>
  readonly [positionalOrder]: ReadonlyArray<string>
  readonly [expandDeferred]: DeferredExpansion
  /** Canonical JS implementation that checks the function's contracts. */
  readonly implementation: Implementation<Operation<Id, V, Args, R, N, C>>
}

/** Any `DerivedOperation`, regardless of its concrete signature. */
export interface AnyDerivedOperation extends AnyOperation {
  readonly definition: {
    readonly body: Expr<never, unknown>
  }
  readonly [positionalOrder]: ReadonlyArray<string>
  readonly [expandDeferred]: DeferredExpansion
  readonly implementation: Implementation
}

/**
 * Give a function with a return Schema a versioned operation name.
 * Select every parameter once in `args` to set the positional order.
 * Its implementation checks the function's contracts against the evaluating table.
 */
export const derived = <
  const Id extends string,
  const V extends number,
  const P extends ParamSchemas,
  R,
  const Args extends ReadonlyArray<Schema.Top>,
  N extends 'strict' | 'own' = 'strict',
  const C extends object = {},
>(spec: {
  readonly id: Id & NotCore<Id>
  readonly version: V
  readonly definition: Fn<P, R>
  // Check claims after the selector has inferred the tuple.
  readonly args: (
    parameters: ParameterReferences<P>,
  ) => PositionalReferences<Args> &
    (NoInfer<C> extends Claims<Args, Schema.Codec<R>>
      ? unknown
      : 'claims must match the operation signature')
  readonly nulls?: N
  readonly claims?: C
  /**
   * Implementations of the operations `definition.body` calls. The body runs
   * only from the table it is evaluated with; `Operation.implementations`
   * adds these to a table holding this operation's `implementation`.
   */
  readonly foreign?: ForeignImplementations
}): DerivedOperation<Id, V, Args, Schema.Codec<R>, N, C, P, R> => {
  const { definition } = spec
  const returns = Option.getOrThrowWith(
    definition.returnSchema,
    () =>
      new Error(
        `[metakit] Operation.derived(${spec.id}@${spec.version}): definition needs a return Schema declared with .returns(schema)`,
      ),
  )
  const references = Object.entries(definition.params).map(
    ([name, schema]) => [name, { [parameterSchema]: schema }] as const,
  )
  const namesByReference = new Map<ParameterReference<Schema.Top>, string>(
    references.map(([name, ref]) => [ref, name]),
  )
  const order: Array<string> = []
  const seen = new Set<string>()
  for (const ref of spec.args(Object.fromEntries(references) as ParameterReferences<P>)) {
    const name = namesByReference.get(ref)
    if (name === undefined) {
      throw new Error(
        `[metakit] Operation.derived(${spec.id}@${spec.version}): args must select references from the supplied parameters`,
      )
    }
    if (seen.has(name)) {
      throw new Error(
        `[metakit] Operation.derived(${spec.id}@${spec.version}): duplicate parameter "${name}" in args`,
      )
    }
    seen.add(name)
    order.push(name)
  }
  if (seen.size !== references.length) {
    const missing = references.map(([name]) => name).filter(name => !seen.has(name))
    throw new Error(
      `[metakit] Operation.derived(${spec.id}@${spec.version}): args is missing parameter(s): ${missing.join(', ')}`,
    )
  }

  const orderedSchemas = order.map(name => definition.params[name]!) as unknown as Args
  const op: Operation<Id, V, Args, Schema.Codec<R>, N, C> = define({
    id: spec.id,
    version: spec.version,
    args: orderedSchemas,
    returns,
    ...(spec.nulls === undefined ? {} : { nulls: spec.nulls }),
    ...(spec.claims === undefined
      ? {}
      : { claims: spec.claims as C & Claims<Args, Schema.Codec<R>> }),
  })

  // The body runs its inner operations only from the table it is evaluated
  // with, so an interpreter allowlist governs them; `implementations` brings
  // the definition-time table into that table (`requires`).
  const implementation: Implementation<typeof op> = {
    op,
    key: Node.foreignName(op.descriptor),
    entry: {
      run: (values, foreign = {}) => {
        const env = Object.fromEntries(order.map((name, index) => [name, values[index]]))
        const result = definition.runChecked(env, { foreign })
        if (Result.isSuccess(result)) return result.success
        // A refusal a term gave comes back unchanged, as the expansion's does; thrown, it
        // would become `failed`. A contract that did not hold keeps its own reason.
        if (Node.isRefusal(result.failure.cause)) return result.failure.cause
        throw result.failure
      },
    },
    ...(spec.foreign === undefined ? {} : { requires: spec.foreign }),
  }

  const positions = new Map(order.map((name, index) => [name, index]))
  const expand: DeferredExpansion = nodes =>
    Result.map(
      definition.deferred(
        Record.map<keyof P & string, Schema.Top, Expr<never, unknown>>(
          definition.params,
          (_, name) => wrap(nodes[positions.get(name)!]!),
        ),
      ),
      expr => expr.node,
    )

  return Object.assign(op, {
    definition,
    [positionalOrder]: order,
    [expandDeferred]: expand,
    implementation,
  })
}

const DEFAULT_MAX_DERIVED_NODES = 10_000

const readParameters = (definition: AnyDerivedOperation['definition']): ReadonlySet<string> => {
  return new Set(
    Option.getOrElse(readsOfNode(definition.body.node), () => []).flatMap(([head]) =>
      head === undefined ? [] : [head],
    ),
  )
}

const anyNull = (args: ReadonlyArray<Node.Node>): Node.Node =>
  args
    .map<Node.Node>(value => Node.Call({ op: isNullOp, args: [value] }))
    .reduce((left, right) => Node.Call({ op: orOp, args: [left, right] }))

/** Whether `node` can never evaluate to a non-finite number (`Infinity`, `-Infinity`, `NaN`). */
const isGuaranteedFinite = (node: Node.Node): boolean =>
  Node.$match(node, {
    Lit: ({ value }) => typeof value !== 'number' || Number.isFinite(value),
    Path: ({ ast }) =>
      Option.exists(ast, value =>
        present(value).every(
          member =>
            isFiniteNumber(member) ||
            (SchemaAST.isLiteral(member) &&
              typeof member.literal === 'number' &&
              Number.isFinite(member.literal)),
        ),
      ),
    Call: ({ op, args }) =>
      !Node.isForeign(op) && op.id === 'null.coalesce'
        ? args.every(isGuaranteedFinite)
        : op.returns === 'number',
    If: ({ then, otherwise }) => isGuaranteedFinite(then) && isGuaranteedFinite(otherwise),
    Match: ({ cases, otherwise }) =>
      cases.every(([, arm]) => isGuaranteedFinite(arm)) &&
      Option.match(otherwise, { onNone: () => true, onSome: isGuaranteedFinite }),
    Opaque: () => false,
    Rows: ({ fold: { id: fold }, op }) =>
      fold === 'count' ||
      fold === 'sum' ||
      fold === 'min' ||
      fold === 'max' ||
      (fold === 'reduce' && op?.returns === 'number'),
  })

/**
 * Symbolically expand calls to any `DerivedOperation` in `ops` using their
 * guarded `Fn` definitions, preserving contracts and strict null propagation
 * for SQL and proof readers. Calls stay unexpanded when a check cannot be
 * stated or discharged, or when the body ignores an argument that may refuse.
 * Detects cyclic expansions and enforces `maxNodes`.
 */
export const expandDerived = <Env, A>(
  expr: Expr<Env, A>,
  ops: ReadonlyArray<AnyDerivedOperation>,
  options?: { readonly maxNodes?: number },
): Expr<Env, A> => {
  const byKey = new Map(
    ops.map(op => [
      Node.foreignName(op.descriptor),
      {
        derivedOp: op,
        reads: readParameters(op.definition),
      },
    ]),
  )
  if (byKey.size === 0) return expr
  const maxNodes = options?.maxNodes ?? DEFAULT_MAX_DERIVED_NODES
  let budget = 0

  const expandNode = (node: Node.Node, active: ReadonlySet<string>): Node.Node => {
    budget += 1
    if (budget > maxNodes) {
      throw new RangeError(`[metakit] Operation.expandDerived exceeded budget of ${maxNodes} nodes`)
    }
    return Node.$match(node, {
      Lit: l => l,
      Path: p => p,
      Opaque: o => o,
      Call: ({ op, args }) => {
        const expandedArgs = args.map(arg => expandNode(arg, active))
        if (!Node.isForeign(op)) return Node.Call({ op, args: expandedArgs })
        const key = Node.foreignName(op)
        const entry = byKey.get(key)
        if (entry === undefined) return Node.Call({ op, args: expandedArgs })
        const { derivedOp, reads } = entry
        const order = derivedOp[positionalOrder]
        if (active.has(key)) {
          throw new Error(
            `[metakit] Operation.expandDerived: cyclic derived operation expansion detected at "${key}"`,
          )
        }
        if (expandedArgs.length !== order.length) {
          throw new Error(
            `[metakit] Operation.expandDerived: "${key}" expected ${order.length} argument(s), got ${expandedArgs.length}`,
          )
        }
        // A deferred call takes a literal null as absence for an optional parameter.
        // An own-null operation passes that value to its implementation as a present key.
        if (
          derivedOp.descriptor.nulls === 'own' &&
          expandedArgs.some(
            (arg, index) =>
              Node.$is('Lit')(arg) &&
              arg.value === null &&
              SchemaAST.isOptional(derivedOp.descriptor.args[index]!.ast),
          )
        ) {
          return Node.Call({ op, args: expandedArgs })
        }
        const riskyReads: Array<Node.Node> = []
        for (const [index, arg] of expandedArgs.entries()) {
          if (cannotRefuse(arg)) continue
          if (reads.has(order[index]!)) {
            riskyReads.push(arg)
          } else {
            return Node.Call({ op, args: expandedArgs })
          }
        }
        const inlined = derivedOp[expandDeferred](expandedArgs)
        if (Result.isFailure(inlined)) return Node.Call({ op, args: expandedArgs })
        const nextActive = new Set(active)
        nextActive.add(key)
        const guardedBody = expandNode(inlined.success, nextActive)
        if (derivedOp.descriptor.returns === 'number' && !isGuaranteedFinite(guardedBody)) {
          return Node.Call({ op, args: expandedArgs })
        }

        if (derivedOp.descriptor.nulls === 'strict' && expandedArgs.length > 0) {
          return Node.If({
            cond: anyNull(expandedArgs),
            then: Node.Lit({ value: null }),
            otherwise: guardedBody,
          })
        }
        if (riskyReads.length > 0) {
          // Even a parameter read by the body may sit in an untaken branch.
          return Node.If({ cond: anyNull(riskyReads), then: guardedBody, otherwise: guardedBody })
        }
        return guardedBody
      },
      If: ({ cond, then: t, otherwise }) =>
        Node.If({
          cond: expandNode(cond, active),
          then: expandNode(t, active),
          otherwise: expandNode(otherwise, active),
        }),
      Match: ({ on, cases, otherwise }) =>
        Node.Match({
          on: expandNode(on, active),
          cases: cases.map(([v, b]) => [v, expandNode(b, active)] as const),
          otherwise: Option.map(otherwise, b => expandNode(b, active)),
        }),
      Rows: rows =>
        Node.mapRows(
          rows,
          source => expandNode(source, active),
          body => expandNode(body, active),
        ),
    })
  }

  return wrap(expandNode(expr.node, new Set()))
}
