/** The closed set of primitive operators, refusals, and the descriptors of operators, core and custom. */
import { Data, Option, type Result, type Schema, type SchemaAST } from 'effect'
import { foreignName } from './foreignNames.js'
import { heldOption } from './heldOption.js'
import { claimsList, LIST_NOT_MADE_HERE } from './loweredTable.js'
import { type Authentic, isAuthentic } from './made.js'
import type { Node } from './nodeTree.js'
import { NAN_REFUSED, NUL_REFUSED } from './portable.js'
import { asText, errorProto, filled, isArray, protoOf } from './platform.js'
import type { OpProperties } from './properties.js'
import type { RefusalReason } from './refusalReasons.js'

// Where a step reads it: one answer, which the lowered runtime holds too.
export { HeldListId } from './loweredTable.js'
export { wellFormed } from './portable.js'

/** The closed set of 52 primitive operators. */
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
  | 'value.as'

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
export const readable = (value: unknown): unknown => {
  const option = heldOption(value)
  return Option.isNone(option) ? value : Option.getOrNull(option.value)
}

let refused!: (value: unknown) => value is Refusal // state: the brand check, set once by the class's static block

export class Refusal extends Data.TaggedError('Refusal')<{
  readonly reason: RefusalReason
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
  claimsList(value)
    ? new Refusal({ reason: 'unsupported', at, detail: LIST_NOT_MADE_HERE })
    : mistyped(at, expected, value)

/** The same for a part of a term, which no stored list is: it asks nothing about one, so a page that only builds a term holds none of that. */
export const mistyped = (at: string, expected: string, value: unknown): Refusal =>
  new Refusal({
    reason: 'ill-typed',
    at,
    detail: `expected ${expected}, got ${isArray(value) ? 'an array' : typeof value}`,
  })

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
    detail: NUL_REFUSED,
  })

/** The refusal of NaN by an operation that orders or compares numbers, as the databases part over it. */
export const unordered = (at: string): Refusal =>
  new Refusal({ reason: 'non-finite', at, detail: NAN_REFUSED })

/** Which operands an operator refuses for themselves, whatever the others hold: text holding a NUL, and NaN. */
export interface Screens {
  readonly nul: boolean
  readonly nan: boolean
}

/** What an operator's result is, which decides the properties that may return an operand of it. */
export type ValueKind = 'number' | 'boolean' | 'text'

/** Reader view of a partly evaluated operand, shared by `judgeNode` and `residualizeNode`. */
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
  /** Static Schema AST of an open operand, where known. */
  readonly ast?: (operand: T) => Option.Option<SchemaAST.AST>
  /** Known lower bound of a partial numeric fold (`count`/`countDistinct`), where known. */
  readonly lowerBound?: (operand: T) => Option.Option<number>
}

/**
 * What a rule makes of a call: a value, one of its operands (or an operand's
 * own), or a call of another operation over the operand and a literal, which
 * partial evaluation takes only where that call refuses nothing of its own,
 * since a refusal names the operation that raised it.
 */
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
  /** When a call of it gives null: a reader that must know asks `mayGiveNull`. */
  readonly givesNull: NullRule
  /**
   * Which operands the operator refuses for themselves, for a reader that
   * asks before it runs one (SQL, the shape queries). Each operator says it:
   * a custom operation cannot, and is taken to refuse both.
   */
  readonly screens: Screens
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

/**
 * When a call gives null, none of its operands being refused. Every operator
 * says it, and `mayGiveNull` (`ops/mayGive.ts`) is the one walk that reads it.
 *
 * - `ifOperands`: where one of the operands listed is null, and no other;
 *   `orElementOf`: or where the list at that operand holds a null (`eq.among`).
 * - `orZeroUnlessRefused`: where an operand is null, and for a divisor of zero
 *   unless the policy at that operand is `'refuse'`, as it is where left out.
 * - `field`: the first operand is null, or the field it names may hold no value.
 */
type NullRule =
  | 'never'
  | 'always'
  | 'ifAnyOperand'
  | 'ifEveryOperand'
  | 'field'
  | { readonly ifOperands: ReadonlyArray<number> }
  | { readonly ifOperands: ReadonlyArray<number>; readonly orElementOf: number }
  | { readonly orZeroUnlessRefused: number }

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
  /** The settled declaration and the acceptance test for its type side. */
  readonly ast: SchemaAST.AST
  readonly admit: (value: unknown) => Result.Result<void, string>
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

/** How a refusal names `part`, which this copy of MetaKit did not make. It never shows the value, which may be a sender's. */
export const notMadeHere = (part: string): string =>
  `${part} this copy of MetaKit did not make: data that carries its mark, a copy of it, or one another copy of @doeixd/metakit made (is it installed or loaded twice?)`

/** What every reader answers for a part of a term this copy of MetaKit did not make, none of whose functions it runs. */
export const unmadePart = (at: string, part: string): Refusal =>
  new Refusal({ reason: 'unsupported', at, detail: notMadeHere(part) })

/**
 * What every reader answers for a call of `op` where this copy of MetaKit did
 * not make it; undefined where it did. A copy of an operator has the real
 * one's name, so the key and the artifact, which write only that, refuse it
 * as evaluation does.
 */
export const unknownOp = (op: AnyOp): Refusal | undefined =>
  isAuthentic('op', op) ? undefined : unmadeOp(op)

/** The `id` of a part this copy did not make, whatever was given in its place, where it is text. */
export const idOf = (part: { readonly id: string } | null | undefined): string | undefined => {
  const id = part?.id
  return typeof id === 'string' ? id : undefined
}

/** The refusal of a call of `op`, which this copy did not make. */
export const unmadeOp = (op: AnyOp): Refusal => {
  const id = idOf(op)
  if (id === undefined) return unmadePart('op', 'an operator')
  const name = isForeign(op) && typeof op.version === 'number' ? `${id}@${op.version}` : id
  return unmadePart(name, `the operator "${name}"`)
}

/** `op` applied to argument values under its null rule; an absent value is null. */
export const apply = (op: Op, args: ReadonlyArray<unknown>): unknown =>
  isAuthentic('op', op) ? applying(op, args, values => op.evaluate(values)) : unmadeOp(op)

/** `run` over argument values under `op`'s null rule; an absent value is null. */
export const applying = (
  op: Authentic<AnyOp>,
  args: ReadonlyArray<unknown>,
  run: (values: ReadonlyArray<unknown>) => unknown,
): unknown => {
  const values = filled(args.length, at => args[at] ?? null)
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
