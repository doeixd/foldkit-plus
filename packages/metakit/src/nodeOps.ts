/** The closed set of primitive operators, refusals, operator descriptors and the foreign table. */
import { Data, Option, type Schema, type SchemaAST } from 'effect'
import type { Node } from './nodeTree.js'
import type { OpProperties } from './properties.js'

/** The closed set of 51 primitive operators. */
export type CoreOpId =
  | 'bool.and'
  | 'bool.or'
  | 'bool.not'
  | 'eq.is'
  | 'eq.in'
  | 'eq.equals'
  | 'eq.among'
  | 'null.isNull'
  | 'null.coalesce'
  | 'str.lowerAscii'
  | 'str.upperAscii'
  | 'str.trim'
  | 'str.concat'
  | 'str.lt'
  | 'str.lte'
  | 'str.gt'
  | 'str.gte'
  | 'ord.lt'
  | 'ord.lte'
  | 'ord.gt'
  | 'ord.gte'
  | 'num.add'
  | 'num.sub'
  | 'num.mul'
  | 'num.neg'
  | 'num.mulScaled'
  | 'num.div'
  | 'num.rem'
  | 'time.addDays'
  | 'time.addMonths'
  | 'time.daysBetween'
  | 'time.startOfMonth'
  | 'time.overlaps'
  | 'str.len'
  | 'str.startsWith'
  | 'str.endsWith'
  | 'str.contains'
  | 'arr.count'
  | 'arr.isEmpty'
  | 'arr.has'
  | 'arr.append'
  | 'arr.include'
  | 'arr.exclude'
  | 'arr.move'
  | 'arr.at'
  | 'arr.with'
  | 'set.union'
  | 'set.intersect'
  | 'set.difference'
  | 'rec.make'
  | 'rec.get'

export type OpId = CoreOpId

/**
 * Evaluation declined to answer: an integer result left the safe range
 * (`unsafe-integer`), a number was NaN or infinite (`non-finite`), an operand
 * was not of the operator's type (`ill-typed`), a `Match` met a value none
 * of its cases names (`unmatched`), a text, equality or `Match` operation met
 * text holding a NUL character, which Postgres cannot store (`unportable`), a
 * foreign operation had no implementation (`unsupported`), the one given
 * threw (`failed`), or a write would give two rows of a keyed list one key
 * (`duplicate-key`). A refusal is not a value: it decides before null, and an
 * operator given a refused operand is refused, as a database refuses a
 * statement it cannot run before any operator answers. Only what needs an
 * operand conditionally passes one by: `null.coalesce` answers its first
 * operand where it has a value, `If` and `Match` evaluate only the
 * branch taken, and an `any` (`every`) fold is true (false) once one element
 * settles it, as SQL's `EXISTS` is. A predicate that is refused does not hold.
 */
/** What evaluation reads of a held value: an `Option`'s value, or null for a none. */
export const readable = (value: unknown): unknown =>
  Option.isOption(value) ? Option.getOrNull(value) : value

/** Shared symbol carrying `rec.make` field hold metadata (`HoldPlan`, canonical descriptor, and keyed info). */
export const FieldHoldKey: unique symbol = Symbol.for('metakit/Rec.keyedHold') // global: compile, nodeKey, artifact, and rec.make all read the same hold metadata

export const HeldListId: unique symbol = Symbol.for('@doeixd/metakit/HeldList') // global: a list held by one copy of the package is read by another only through this shared key

let refused!: (value: unknown) => value is Refusal // state: the brand check, set once by the class's static block

export class Refusal extends Data.TaggedError('Refusal')<{
  readonly reason:
    | 'unsafe-integer'
    | 'non-finite'
    | 'ill-typed'
    | 'unmatched'
    | 'unportable'
    | 'unsupported'
    | 'failed'
    | 'duplicate-key'
  /** The operator id, or `if` or `match`. */
  readonly at: string
  readonly detail: string
}> {
  // Its brand: a private field only this class's constructor gives, read by `#brand in`, which no
  // `Symbol.hasInstance`, prototype or proxy can answer for.
  readonly #brand = true

  override get message(): string {
    return `${this.at}: ${this.detail}`
  }

  static {
    refused = (value: unknown): value is Refusal =>
      typeof value === 'object' && value !== null && #brand in value
  }
}

// Effect's shared `none`, which every `Option.none()` gives and every step reads (a guard's answer,
// a read of an absent place): frozen when MetaKit loads, so no caller gives it a `_tag` or `value`
// of its own. Effect writes nothing on it after (its hash is kept in a `WeakMap`).
Object.freeze(Option.none()) // at load

// A caller reaches the class as a refusal's `constructor`: nothing it holds may change.
Object.freeze(Refusal) // at load
Object.freeze(Refusal.prototype) // at load

/** Whether `value` is a refusal this class made: by its private brand, never `instanceof`. */
export const isRefusal = (value: unknown): value is Refusal => refused(value)

/** The refusal of an operand that is not of the operator's type. */
export const illTyped = (at: string, expected: string, value: unknown): Refusal =>
  new Refusal({
    reason: 'ill-typed',
    at,
    detail: `expected ${expected}, got ${isArray(value) ? 'an array' : typeof value}`,
  })

// Captured here, not from `platform.ts`, which a page reading terms keeps off.
const isArray = Array.isArray // at load
const reflectApply = Reflect.apply // at load
const define = Reflect.defineProperty // at load
const protoOf = Object.getPrototypeOf // at load
const errorProto: object = Error.prototype // at load
const asText = String // at load
const SetOf = Set // at load
const setHas = Set.prototype.has // at load
const setAdd = Set.prototype.add // at load
const MapOf = Map // at load
const mapHas = Map.prototype.has // at load
const mapSet = Map.prototype.set // at load

// The one descriptor `append` hands the platform: no prototype, so a `get` or `set` a caller adds to
// `Object.prototype` never joins it.
const slot: PropertyDescriptor = /* @__PURE__ */ Object.setPrototypeOf(
  { value: undefined, enumerable: true, writable: true, configurable: true },
  null,
)

/** `value` put after the last element of `out`, an array handed to an implementation, as a data property: no setter on `Array.prototype` runs. */
const append = (out: Array<unknown>, value: unknown): void => {
  slot.value = value
  define(out, out.length, slot)
  slot.value = undefined
}

/** Whether `value` is an object with `Error.prototype` on its chain, as `instanceof Error` asks, without reading `Error[Symbol.hasInstance]`. */
const isError = (value: unknown): boolean => {
  if (typeof value !== 'object' || value === null) return false
  for (let proto = protoOf(value); proto !== null; proto = protoOf(proto))
    if (proto === errorProto) return true
  return false
}

/** The refusal of text holding a NUL character, which every text, equality and `Match` operation gives. */
export const unportable = (at: string): Refusal =>
  new Refusal({
    reason: 'unportable',
    at,
    detail: 'text holding a NUL character, which Postgres cannot store',
  })

/** The refusal of NaN by an operation that orders or compares numbers, as the databases part over it. */
export const unordered = (at: string): Refusal =>
  new Refusal({ reason: 'non-finite', at, detail: 'NaN has no order and no equal' })

// Text is read by code unit, each a text of one unit compared as such: no string method runs.

const isHigh = (unit: string | undefined): boolean =>
  unit !== undefined && unit >= '\uD800' && unit <= '\uDBFF'
const isLow = (unit: string | undefined): boolean =>
  unit !== undefined && unit >= '\uDC00' && unit <= '\uDFFF'

/** `text` as SQLite's and Postgres's drivers hold it: each lone surrogate as U+FFFD. */
export const wellFormed = (text: string): string => {
  // Most text holds no surrogate: it is given back as it is, and built again only where one is found.
  let surrogate = false
  for (let at = 0; at < text.length && !surrogate; at++)
    surrogate = isHigh(text[at]) || isLow(text[at])
  if (!surrogate) return text
  let out = ''
  let changed = false
  for (let at = 0; at < text.length; at++) {
    const unit = text[at]!
    if (isHigh(unit) && isLow(text[at + 1])) {
      out += unit + text[at + 1]!
      at++
    } else if (isHigh(unit) || isLow(unit)) {
      out += '�'
      changed = true
    } else out += unit
  }
  return changed ? out : text
}

/** What an operator's result is, which decides the properties that may return an operand of it. */
export type ValueKind = 'number' | 'boolean' | 'text'

/**
 * What a reader shows of an operand it has partly evaluated: the value it is
 * known to hold, and what its residual would be: its kind, whether it cannot
 * be refused (`cannotRefuse`), whether it is a read, a read holding neither
 * NUL text nor NaN (`isPortableRead`), a call of one argument, or the same
 * term as another. Each reader of a partly known environment (`judgeNode`,
 * `residualizeNode`) gives one, so a rule is written once for both.
 */
export interface View<T> {
  readonly known: (operand: T) => Option.Option<unknown>
  readonly kind: (operand: T) => Option.Option<ValueKind>
  readonly cannotRefuse: (operand: T) => boolean
  readonly isRead: (operand: T) => boolean
  readonly isPortableRead: (operand: T) => boolean
  /** A number it holds is within ±(2^53−1) (`isSafeRead`). */
  readonly safe: (operand: T) => boolean
  readonly unary: (operand: T) => { readonly id: string; readonly arg: T } | undefined
  readonly same: (left: T, right: T) => boolean
  /** Static Schema AST of an open operand (a path or a custom call's result), where known. */
  readonly ast?: (operand: T) => Option.Option<SchemaAST.AST>
}

/** What a rule makes of a call: a value, one of its operands (or an operand's own), or a call of another operation over the operand and a literal. */
export type Rewrite<T> =
  | { readonly value: unknown }
  | { readonly operand: T }
  | { readonly call: Op; readonly operand: T; readonly literal: unknown }

/**
 * An operator's descriptor: everything known of it, so a reader holds the
 * facts of the operators it meets and no others. A `Call` holds the
 * descriptor itself, so a page that uses one operator ships that operator's
 * evaluator and laws alone. A reader that needs every operator assembles its
 * table from `coreOps` where it runs (`opProperties`).
 */
export interface Op<Id extends CoreOpId = CoreOpId> {
  /** Absent: what tells a core operator from a `ForeignOp`. */
  readonly _tag?: undefined
  readonly id: Id
  /** What a result that is neither null nor a refusal is; `operand`: one of its operands (`null.coalesce`). */
  readonly returns: ValueKind | 'operand'
  /**
   * `strict`: a refused operand gives the refusal, then an operand `refuses`
   * names its refusal, then a null operand gives null, all before `evaluate`
   * runs. `own`: `evaluate` decides (Kleene `and`/`or`, null-safe equality,
   * `isNull`, SQL's `in`).
   */
  readonly nulls: 'strict' | 'own'
  /**
   * The refusal of one operand the operator refuses whatever the others hold
   * (text holding a NUL, NaN), which a strict operator gives before null.
   */
  readonly refuses?: (value: unknown, index?: number) => Refusal | undefined
  /** The operator on argument values. It never throws: it returns a `Refusal`. */
  readonly evaluate: (args: ReadonlyArray<unknown>) => unknown
  /**
   * What the operator keeps, each confirmed against `evaluate` by
   * `@doeixd/metakit/conformance`: partial evaluation rewrites by `identity`,
   * `absorbing`, `idempotent`, `reflexive` and `involution`; the checker
   * reads `monotone`. `{}` where it keeps none a reader uses.
   */
  readonly properties: OpProperties
  /**
   * Present where the operator refuses only for its operands' values: a call
   * whose operands cannot be refused, each of kind `over` where one is named,
   * cannot be refused (no result past a range). Absent where a result can be
   * refused whatever the operands (an overflow), or where that is not shown.
   * The guard of every rewrite that drops such a call. A custom operation
   * says the same with its `total` claim.
   */
  readonly total?: { readonly over?: ValueKind }
  /**
   * The operator's own partial-evaluation rule, tried before its
   * `properties`: a rewrite no property states (`eq.in` over one known
   * candidate is `eq.is`; a known first operand decides `null.coalesce`).
   */
  readonly partial?: <T>(view: View<T>, args: ReadonlyArray<T>) => Option.Option<Rewrite<T>>
}

/** Side an identity or absorbing element applies on. */
export type ClaimSide = 'left' | 'right' | 'both'

/** Monotonicity direction for one argument of a custom operation. */
export type MonotoneDirection = 'up' | 'down' | 'none'

/** The claims on a `ForeignOp` descriptor. */
export interface ForeignClaims {
  readonly identity?: { readonly value: unknown; readonly side: ClaimSide }
  readonly absorbing?: {
    readonly value: unknown
    readonly result: unknown
    readonly side: ClaimSide
  }
  readonly idempotent?: true
  readonly commutative?: true
  readonly associative?: true | { readonly unlessRefused: true }
  readonly invertible?: { readonly inverse: ForeignOp | 'self' }
  readonly retraction?: { readonly of: ForeignOp }
  readonly monotone?: ReadonlyArray<MonotoneDirection>
  /** Never throws or refuses given in-Schema, non-refused arguments. */
  readonly total?: true
}

/** A precompiled Schema guard carried on a `ForeignOp` for runtime domain enforcement. */
export interface ForeignSchemaCheck {
  readonly is: (value: unknown) => boolean
  /** Why the Schema refuses `value`, in Effect's words; read for a value `is` refuses. */
  readonly issue: (value: unknown) => string
}

/**
 * An operation an application defines, outside the closed set: carried by
 * its `id` and `version`, with no evaluator, since a page and a server may
 * hold different implementations of it or none. Each reader takes the
 * implementations from its caller, and refuses a call it holds none for.
 */
export interface ForeignOp {
  readonly _tag: 'Foreign'
  readonly id: string
  readonly version: number
  /** What a result that is neither null nor a refusal is. */
  readonly returns: ValueKind | 'object'
  /** `strict`: a null argument gives null, and a refused one the refusal, before an implementation runs. */
  readonly nulls: 'strict' | 'own'
  /** Argument Schemas when declared through `Operation.define`. */
  readonly args?: ReadonlyArray<Schema.Top>
  /** Result Schema when declared through `Operation.define`. */
  readonly result?: Schema.Top
  /** Precompiled argument guards built once at `Operation.define`. */
  readonly checkArgs?: ReadonlyArray<ForeignSchemaCheck>
  /** Precompiled result guard built once at `Operation.define`. */
  readonly checkResult?: ForeignSchemaCheck
  /** What the operation declares it keeps. */
  readonly claims: ForeignClaims
  /** A derived operation's meaning, which a hash of any call covers (`Operation.derived`). */
  readonly definition?: ForeignDefinition
}

/**
 * A derived operation's function, carried on its descriptor so every call
 * reaches it. Its definition hash (`Artifact.operationFingerprint`) covers all
 * but the `ensures` parts, which its contract hash adds (`Artifact.operationHashes`).
 */
export interface ForeignDefinition {
  /** Each parameter's name and Schema, in the call's argument order. */
  readonly params: ReadonlyArray<readonly [name: string, schema: Schema.Top]>
  readonly result: Schema.Top
  /** The function's `where` clauses, which a call fails on. */
  readonly where: ReadonlyArray<Node>
  /**
   * The checks a composed function makes of an intermediate value, which a
   * call fails on: where `when` holds, `expr`'s value must satisfy `schema`.
   * `ensures` is what the composed function promised of that value.
   */
  readonly obligations: ReadonlyArray<{
    readonly when: Option.Option<Node>
    readonly expr: Node
    readonly schema: Option.Option<Schema.Top>
    readonly ensures: ReadonlyArray<Node>
  }>
  readonly body: Node
  /** The function's postconditions over `{ params, result }`, which no call checks. */
  readonly ensures: ReadonlyArray<Node>
}

/** An operator a `Call` may name: a core one, which carries its evaluator, or a foreign one. */
export type AnyOp = Op | ForeignOp

/** Whether `op` is a foreign operation, which carries no evaluator. */
export const isForeign = (op: AnyOp): op is ForeignOp => op._tag === 'Foreign'

/** The prefixes of the core operators' ids, which a foreign operation may not take. */
export const RESERVED_PREFIXES = [
  'bool.',
  'eq.',
  'null.',
  'ord.',
  'num.',
  'time.',
  'str.',
  'arr.',
  'set.',
  'rec.',
  'rows.',
] as const

/**
 * A foreign operation's name in every reader's table of implementations:
 * `id@version`, so two versions of one operation are two entries.
 */
export const foreignName = (op: Pick<ForeignOp, 'id' | 'version'>): string =>
  `${op.id}@${op.version}`

/** The names of `ops`, as `isForeignAllowed` tests them. */
export const foreignAllowlist = (
  ops: ReadonlyArray<Pick<ForeignOp, 'id' | 'version'>>,
): ReadonlySet<string> => {
  const names = new SetOf<string>()
  for (let at = 0, length = ops.length; at < length; at++)
    reflectApply(setAdd, names, [foreignName(ops[at]!)])
  return names
}

/**
 * An operation as `Operation.define` returns it, named by the descriptor it
 * holds: what a table of `[operation, value]` pairs names each entry by. Only
 * the name is read, so a generic operation is named by its id and version.
 */
export interface ForeignOperation {
  readonly descriptor: Pick<ForeignOp, 'id' | 'version'>
}

/**
 * The entries of a list of `[operation, value]` pairs by `id@version`.
 * An operation listed twice throws, naming `table`.
 */
export const foreignTable = <V>(
  pairs: ReadonlyArray<readonly [ForeignOperation, V]>,
  table: string,
): ReadonlyMap<string, V> => {
  const entries = new MapOf<string, V>()
  for (let at = 0, length = pairs.length; at < length; at++) {
    const pair = pairs[at]!
    const name = foreignName(pair[0].descriptor)
    if (reflectApply(mapHas, entries, [name])) {
      throw new Error(`[metakit] ${table}: ${name} is listed twice; list each operation once.`)
    }
    reflectApply(mapSet, entries, [name, pair[1]])
  }
  return entries
}

/**
 * Whether a foreign operation's `id@version` name is permitted by `allowlist`.
 * Matches exact `id@version` names; `undefined` permits every operation.
 */
export const isForeignAllowed = (
  name: string,
  allowlist: ReadonlySet<string> | undefined,
): boolean => allowlist === undefined || reflectApply(setHas, allowlist, [name])

/** The refusal of a call of an operation the reader holds no implementation of. */
export const unsupported = (op: ForeignOp, detail = 'no implementation was given'): Refusal =>
  new Refusal({ reason: 'unsupported', at: op.id, detail: `${foreignName(op)}: ${detail}` })

/** The refusal of a call whose implementation threw, with what it threw. */
export const failed = (op: ForeignOp, error: unknown): Refusal =>
  new Refusal({
    reason: 'failed',
    at: op.id,
    detail: `${foreignName(op)}: ${isError(error) ? (error as Error).message : asText(error)}`,
  })

/** `op` applied to argument values under its null rule; an absent value is null. */
export const apply = (op: Op, args: ReadonlyArray<unknown>): unknown =>
  applying(op, args, values => op.evaluate(values))

/** `run` over argument values under `op`'s null rule; an absent value is null. */
export const applying = (
  op: AnyOp,
  args: ReadonlyArray<unknown>,
  run: (values: ReadonlyArray<unknown>) => unknown,
): unknown => {
  const values: Array<unknown> = []
  for (let at = 0, length = args.length; at < length; at++)
    append(values, args[at] === undefined ? null : args[at])
  if (op.nulls === 'strict') {
    for (let index = 0; index < values.length; index++)
      if (isRefusal(values[index])) return values[index]
    const refuses = isForeign(op) ? undefined : op.refuses
    if (refuses !== undefined) {
      for (let index = 0; index < values.length; index++) {
        const value = values[index]
        const screened = value === null ? undefined : refuses(value, index)
        if (screened !== undefined) return screened
      }
    }
    for (let index = 0; index < values.length; index++) if (values[index] === null) return null
  }
  return run(values)
}
