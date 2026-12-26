/**
 * `Operation.define` and the declaration types, fixed and generic
 * (`@doeixd/metakit/operation`); the claims are `operationClaims.ts`. Defining checks only what costs
 * nothing; `Operation.validate` (`operationSchema.ts`) walks the Schemas.
 */
import { Result, Schema, SchemaAST } from 'effect'
import { dataValue } from './literalValue.js'
import { toLogicalValue } from './logicalDomain.js'
import { made } from './made.js'
import * as Node from './node.js'
import { toNode, wrap } from './ops/core.js'
import type { Call } from './operationCall.js'
import type { Claims, StoredClaims } from './operationClaims.js'
import {
  OperationTypeId,
  operationRecord,
  type OperationVariance,
  type Top,
} from './operationTop.js'
import type { Expr } from './path.js'
import { freeze, isArray, listOf, map } from './platform.js'
import { settled } from './schemaOwn.js'

type CorePrefix = (typeof Node.RESERVED_PREFIXES)[number]

/**
 * Rejects ids starting with any core operator prefix (`bool.`, `num.`, …). The
 * refusal is an object naming the rule, since a sentence intersected with the
 * id's own literal would reduce to `never` and say nothing.
 */
export type NotCore<Id extends string> = Id extends `${CorePrefix}${string}`
  ? { readonly 'an id must not start with a core prefix': CorePrefix }
  : unknown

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
export type Operation<
  Id extends string,
  V extends number,
  Args extends ReadonlyArray<Schema.Top>,
  R extends Schema.Top,
  N extends 'strict' | 'own',
  C extends object = {},
> = Call<Args, R, N> & {
  readonly [OperationTypeId]: OperationVariance<Id, V, Args, R, N, C>
  readonly descriptor: Descriptor<Id, V, Args, R, N, C>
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
export type AnyGenericOperation = (...schemas: never) => Top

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
): Top | ((...schemas: ReadonlyArray<Schema.Top>) => Top) {
  if (!('over' in spec)) return declare(spec, {})
  if ('args' in spec || 'returns' in spec || 'claims' in spec) {
    throw invalidDefinition(
      `"${spec.id}" gives both over and a fixed signature; give args and returns, or over, which returns the claims with them.`,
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
const instantiations = new WeakMap<Pick<Node.ForeignOp, 'id' | 'version'>, AnyGenericOperation>()

/** The id and version a generic operation's instantiations share, or none for a function `define` did not make. */
export const genericHead = (op: AnyGenericOperation): GenericHead | undefined => generics.get(op)

/** The generic operation `descriptor` is an instantiation of, or none for an operation declared at fixed Schemas. */
export const genericOf = (
  descriptor: Pick<Node.ForeignOp, 'id' | 'version'>,
): AnyGenericOperation | undefined => instantiations.get(descriptor)

/** The instantiations made at one prefix of Schema arguments: the one at exactly them, and the longer ones by the next Schema. */
interface Instances {
  // state: the operation at exactly this prefix, made on first use.
  at?: Top
  readonly next: WeakMap<Schema.Top, Instances>
}

/**
 * The generic operation of `spec`. Its id and version are checked now; an
 * instantiation runs `over` and `declare` once per tuple of Schema values,
 * kept in a `WeakMap` per position so an unused Schema's operation dies with it.
 */
const generic = (given: AnyGenericSignature) => {
  const spec = { ...given } // each part read once: what is checked is what every instantiation holds
  const version = checkHead(spec.id, spec.version)
  const { over } = spec
  if (typeof over !== 'function') {
    throw invalidDefinition(
      `over of "${spec.id}" is ${String(over)}; give a function from Schemas to the signature.`,
    )
  }
  const root: Instances = { next: new WeakMap() }
  const instantiate = (...schemas: ReadonlyArray<Schema.Top>): Top => {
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
    const shape = { ...over(...schemas) }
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
    throw invalidDefinition(
      `"${id}" is under the core prefix "${reserved}"; choose an id outside ${Node.RESERVED_PREFIXES.join(', ')}.`,
    )
  }
  if (id.includes('@')) {
    throw invalidDefinition(
      `"${id}" contains "@", which separates an operation id from its version; choose an id without "@".`,
    )
  }
  const version = given ?? 1
  if (!Number.isSafeInteger(version) || version < 1) {
    throw invalidDefinition(
      `the version of "${id}" is ${String(version)}; a version is a positive integer, and a changed meaning takes a new one.`,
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
  const admit = (value: unknown) => {
    const result = decode(value)
    return Result.isFailure(result)
      ? Result.fail(result.failure.message)
      : Result.succeed(undefined)
  }
  return {
    ast: schema.ast,
    admit,
    is: value => Result.isSuccess(admit(value)),
    issue: value =>
      Result.match(admit(value), { onFailure: message => message, onSuccess: () => 'admitted' }),
  }
}

/**
 * A claimed value, held as a literal holds one, since each reader puts it where a literal goes (a
 * term, a hash, SQL): an Option by what it holds and a none as null, the rest a frozen copy. Refused
 * where no literal holds it.
 */
const claimedValue = (value: unknown, claim: string, id: string): unknown => {
  const held = toLogicalValue(value, id)
  if (Node.isRefusal(held)) throw invalidDefinition(`the ${claim} of "${id}" holds ${held.detail}`)
  return dataValue(held, () => `cannot be the ${claim} of "${id}": it holds a value no term can`)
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
  readonly invertible?: { readonly inverse: 'self' | Top } | string
  readonly retraction?: { readonly of: Top } | string
  readonly monotone?: ReadonlyArray<Node.MonotoneDirection>
  readonly total?: true
}

/** The descriptor of an operation a claim names, read once. Throws for an operation MetaKit did not make. */
const claimed = ({ descriptor }: Top): Node.ForeignOp => {
  const unmade = Node.unknownOp(descriptor)
  if (unmade !== undefined) throw unmade
  return descriptor
}

/** The claims a descriptor carries: frozen, an operation a claim names held as its descriptor. A sentence the types put in place of a claim states none. */
const toForeignClaims = (id: string, stated: StatedClaims | undefined): Node.ForeignClaims => {
  if (stated === undefined) return Object.freeze({})
  const {
    identity,
    absorbing,
    idempotent,
    commutative,
    associative,
    invertible,
    retraction,
    monotone,
    total,
  } = stated
  const inverse = typeof invertible === 'object' ? invertible.inverse : undefined
  return Object.freeze({
    ...(identity === undefined || typeof identity === 'string'
      ? {}
      : {
          identity: Object.freeze({
            value: claimedValue(identity.value, 'identity', id),
            side: identity.side,
          }),
        }),
    ...(absorbing === undefined || typeof absorbing === 'string'
      ? {}
      : {
          absorbing: Object.freeze({
            value: claimedValue(absorbing.value, 'absorbing value', id),
            result: claimedValue(absorbing.result, 'absorbing result', id),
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
    ...(inverse === undefined
      ? {}
      : {
          invertible: Object.freeze({
            inverse: inverse === 'self' ? 'self' : claimed(inverse),
          }),
        }),
    ...(retraction === undefined || typeof retraction === 'string'
      ? {}
      : { retraction: Object.freeze({ of: claimed(retraction.of) }) }),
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
  // Each part is read once, the list by its positions: what is checked here is what the descriptor holds.
  const { id, args: given } = spec
  const returns = settled(spec.returns)
  // A list by its positions, whatever it says of itself; one that can only be walked, by walking it once.
  const listed = isArray(given) ? listOf(given) : Array.from(given)
  const args = freeze(map(listed, settled))
  // cast: an omitted version infers `V` as its default, 1.
  const version = checkHead(id, spec.version) as V
  const claims = toForeignClaims(id, spec.claims)
  if (claims.monotone !== undefined && claims.monotone.length !== args.length) {
    throw invalidDefinition(
      `monotone claim of "${id}" has length ${claims.monotone.length}, expected ${args.length} to match args.`,
    )
  }
  const undone = claims.retraction?.of
  if (undone !== undefined && (args.length !== 1 || undone.args?.length !== 1)) {
    throw invalidDefinition(
      `retraction claim of "${id}" undoes ${Node.foreignName(undone)}; a retraction and the operation it undoes each take one argument.`,
    )
  }

  // Every level is the operation's own, so what a reader checked of it stays so.
  const descriptor = made('op', {
    _tag: 'Foreign' as const,
    id,
    version,
    returns: valueKind(returns.ast) ?? ('object' as const),
    // cast: an omitted null rule infers `N` as its default, 'strict'.
    nulls: (spec.nulls ?? 'strict') as N,
    // cast: the copy of a tuple is the same tuple.
    args: args as ReadonlyArray<Schema.Top> as Args,
    result: returns,
    checkArgs: freeze(args.map(schema => freeze(checkOf(schema)))),
    checkResult: freeze(checkOf(returns)),
    // cast: `toForeignClaims` stores what `C` states, an inverse as its descriptor, which `StoredClaims` says; a generic body cannot relate the two.
    claims: claims as Node.ForeignClaims & StoredClaims<C>,
    ...extra,
  })

  const build = (...args: ReadonlyArray<unknown>): Expr<unknown, unknown> => {
    if (args.length !== descriptor.args.length) {
      throw new Error(
        `[metakit] ${Node.foreignName(descriptor)} expects ${descriptor.args.length} arguments, got ${args.length}`,
      )
    }
    return wrap(Node.Call({ op: descriptor, args: args.map(toNode) }))
  }
  // cast: `Call` picks its form by `Args`'s arity, which a body generic in `Args` cannot resolve.
  return Object.assign(build, {
    [OperationTypeId]: operationRecord,
    descriptor,
  }) as unknown as Operation<Id, V, Args, R, N, C> & {
    readonly descriptor: X
  }
}

function invalidDefinition(detail: string) {
  return new Error('[metakit] Operation.define: ' + detail)
}
