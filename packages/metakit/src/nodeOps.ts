/** The closed set of primitive operators, refusals, operator descriptors and the foreign table. */
import { Data, Option, type Schema, type SchemaAST } from 'effect'
import type { Node } from './nodeTree.js'
import { isPlainObject } from './plain.js'
import type { OpProperties } from './properties.js'

/** The closed set of 50 primitive operators. */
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
 * foreign operation had no implementation (`unsupported`), or the one given
 * threw (`failed`). A refusal is not a value: it decides before null, and an
 * operator given a refused operand is refused, as a database refuses a
 * statement it cannot run before any operator answers. Only what needs an
 * operand conditionally passes one by: `null.coalesce` answers its first
 * operand where it has a value, `If` and `Match` evaluate only the
 * branch taken, and an `any` (`every`) fold is true (false) once one element
 * settles it, as SQL's `EXISTS` is. A predicate that is refused does not hold.
 */
export class Refusal extends Data.TaggedError('Refusal')<{
  readonly reason:
    | 'unsafe-integer'
    | 'non-finite'
    | 'ill-typed'
    | 'unmatched'
    | 'unportable'
    | 'unsupported'
    | 'failed'
  /** The operator id, or `if` or `match`. */
  readonly at: string
  readonly detail: string
}> {
  override get message(): string {
    return `${this.at}: ${this.detail}`
  }
}

export const isRefusal = (value: unknown): value is Refusal => value instanceof Refusal

/** The refusal of an operand that is not of the operator's type. */
export const illTyped = (at: string, expected: string, value: unknown): Refusal =>
  new Refusal({
    reason: 'ill-typed',
    at,
    detail: `expected ${expected}, got ${Array.isArray(value) ? 'an array' : typeof value}`,
  })

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g
const REPLACEMENT = String.fromCharCode(0xfffd)

/** `text` as SQLite's and Postgres's drivers hold it: each lone surrogate as U+FFFD. */
export const wellFormed = (text: string): string => text.replace(LONE_SURROGATE, REPLACEMENT)

const textIdentityInner = (
  value: unknown,
  seen: Set<object>,
  memo: Map<object, unknown>,
): unknown => {
  if (typeof value === 'string') return wellFormed(value)
  if (value === null || typeof value !== 'object') return value
  if (memo.has(value)) return memo.get(value)
  if (seen.has(value)) return value
  if (Option.isOption(value)) {
    if (Option.isNone(value)) return value
    seen.add(value)
    const next = textIdentityInner(value.value, seen, memo)
    seen.delete(value)
    const result = next === value.value ? value : Option.some(next)
    memo.set(value, result)
    return result
  }
  if (Array.isArray(value)) {
    seen.add(value)
    let out: Array<unknown> | undefined
    for (let i = 0; i < value.length; i++) {
      const item = value[i]
      const next = textIdentityInner(item, seen, memo)
      if (next !== item && out === undefined) out = value.slice()
      if (out !== undefined) out[i] = next
    }
    seen.delete(value)
    const result = out ?? value
    memo.set(value, result)
    return result
  }
  if (isPlainObject(value)) {
    seen.add(value)
    let out: Record<string, unknown> | undefined
    for (const key of Object.keys(value)) {
      const item = value[key]
      const next = textIdentityInner(item, seen, memo)
      if (next !== item) {
        if (out === undefined) {
          out = (Object.getPrototypeOf(value) === null ? Object.create(null) : {}) as Record<
            string,
            unknown
          >
          for (const k of Object.keys(value)) {
            Object.defineProperty(out, k, {
              value: value[k],
              enumerable: true,
              writable: true,
              configurable: true,
            })
          }
        }
        Object.defineProperty(out, key, {
          value: next,
          enumerable: true,
          writable: true,
          configurable: true,
        })
      }
    }
    seen.delete(value)
    const result = out ?? value
    memo.set(value, result)
    return result
  }
  return value
}

/**
 * A value as every reader compares it: text as a database holds it
 * (`wellFormed`), so `'\uD800'` and `'\uFFFD'` are one text to equality, a
 * `Match`, the checker and the solver alike; arrays, `Option.some` values and
 * plain objects are normalized recursively, returning the input unchanged when
 * nothing differs.
 */
export const textIdentity = (value: unknown): unknown => {
  if (typeof value === 'string') return wellFormed(value)
  if (value === null || typeof value !== 'object') return value
  return textIdentityInner(value, new Set(), new Map())
}

const valueHoldsNul = (value: unknown, seen: Set<object>): boolean => {
  if (typeof value === 'string') return value.includes('\u0000')
  if (value === null || typeof value !== 'object') return false
  if (seen.has(value)) return false
  seen.add(value)
  if (Option.isOption(value)) return Option.isSome(value) && valueHoldsNul(value.value, seen)
  if (Array.isArray(value)) return value.some(item => valueHoldsNul(item, seen))
  if (isPlainObject(value)) {
    for (const key of Object.keys(value)) {
      if (valueHoldsNul(value[key], seen)) return true
    }
  }
  return false
}

/** Whether one of `values` (or a nested array/plain-object candidate) is text holding a NUL character. */
export const holdsNul = (values: ReadonlyArray<unknown>): boolean =>
  values.some(value => valueHoldsNul(value, new Set()))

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

const refusedForEqualityInner = (
  at: string,
  value: unknown,
  seen: Set<object>,
): Refusal | undefined => {
  if (typeof value === 'string') return value.includes('\u0000') ? unportable(at) : undefined
  if (typeof value === 'number') return Number.isNaN(value) ? unordered(at) : undefined
  if (value === null || typeof value !== 'object') return undefined
  if (Option.isOption(value)) {
    if (Option.isNone(value) || seen.has(value)) return undefined
    seen.add(value)
    return refusedForEqualityInner(at, value.value, seen)
  }
  if (Array.isArray(value)) {
    if (seen.has(value)) return undefined
    seen.add(value)
    for (const item of value) {
      const refused = refusedForEqualityInner(at, item, seen)
      if (refused !== undefined) return refused
    }
    return undefined
  }
  if (isPlainObject(value)) {
    if (seen.has(value)) return undefined
    seen.add(value)
    for (const key of Object.keys(value)) {
      const refused = refusedForEqualityInner(at, value[key], seen)
      if (refused !== undefined) return refused
    }
    return undefined
  }
  return undefined
}

/**
 * The refusal of an operand an equality refuses whatever the others hold:
 * text holding a NUL, or NaN; candidates, arrays and plain objects are looked into.
 */
export const refusedForEquality = (at: string, value: unknown): Refusal | undefined => {
  if (typeof value === 'string') return value.includes('\u0000') ? unportable(at) : undefined
  if (typeof value === 'number') return Number.isNaN(value) ? unordered(at) : undefined
  if (value === null || typeof value !== 'object') return undefined
  return refusedForEqualityInner(at, value, new Set())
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
  readonly refuses?: (value: unknown) => Refusal | undefined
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

/** Algebraic claims carried on a `ForeignOp` descriptor. */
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
  readonly monotone?: ReadonlyArray<MonotoneDirection>
  /** Never throws or returns a `Refusal` when given non-refused arguments matching its Schemas. */
  readonly total?: true
}

/** A precompiled Schema guard carried on a `ForeignOp` for runtime domain enforcement. */
export interface ForeignSchemaCheck {
  readonly is: (value: unknown) => boolean
  readonly describe: string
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
): ReadonlySet<string> => new Set(ops.map(foreignName))

/**
 * An operation as `Operation.define` returns it, named by the descriptor it
 * holds: what a table of `[operation, value]` pairs names each entry by.
 */
export interface ForeignOperation {
  readonly descriptor: ForeignOp
}

/**
 * The entries of a list of `[operation, value]` pairs by `id@version`.
 * An operation listed twice throws, naming `table`.
 */
export const foreignTable = <V>(
  pairs: ReadonlyArray<readonly [ForeignOperation, V]>,
  table: string,
): ReadonlyMap<string, V> => {
  const entries = new Map<string, V>()
  for (const [op, value] of pairs) {
    const name = foreignName(op.descriptor)
    if (entries.has(name)) {
      throw new Error(`[metakit] ${table}: ${name} is listed twice; list each operation once.`)
    }
    entries.set(name, value)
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
): boolean => allowlist === undefined || allowlist.has(name)

/** The refusal of a call of an operation the reader holds no implementation of. */
export const unsupported = (op: ForeignOp, detail = 'no implementation was given'): Refusal =>
  new Refusal({ reason: 'unsupported', at: op.id, detail: `${foreignName(op)}: ${detail}` })

/** The refusal of a call whose implementation threw, with what it threw. */
export const failed = (op: ForeignOp, error: unknown): Refusal =>
  new Refusal({
    reason: 'failed',
    at: op.id,
    detail: `${foreignName(op)}: ${error instanceof Error ? error.message : String(error)}`,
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
  const values = args.map(arg => (arg === undefined ? null : arg))
  if (op.nulls === 'strict') {
    const refused = values.find(isRefusal)
    if (refused !== undefined) return refused
    const refuses = isForeign(op) ? undefined : op.refuses
    if (refuses !== undefined) {
      for (const value of values) {
        const screened = value === null ? undefined : refuses(value)
        if (screened !== undefined) return screened
      }
    }
    if (values.includes(null)) return null
  }
  return run(values)
}
