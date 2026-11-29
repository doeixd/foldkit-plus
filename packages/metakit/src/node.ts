/**
 * The seven kinds of node every MetaKit expression is made of, and the closed
 * set of 47 primitive operators (`CoreOpId`).
 *
 * Every reader's table (`sqlOps`, `abstractOps`, `smtOps`, `opProperties`) is
 * typed by `CoreOpId`, and `coreOps` (from `@doeixd/metakit/build`) holds the operator
 * descriptors under the same type, so adding a primitive fails to compile
 * until every reader implements it. Derived helpers (`min`, `max`, `abs`,
 * `clamp`, `between`, `isNotNull`, `implies`) are plain TypeScript functions
 * over `If` and the primitives and need no table entry.
 */
import { Data, Option, type Schema, type SchemaAST } from 'effect'
import type { OpProperties } from './properties.js'

/** The closed set of 47 primitive operators. */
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
  | 'set.union'
  | 'set.intersect'
  | 'set.difference'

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

/**
 * A value as every reader compares it: text as a database holds it
 * (`wellFormed`), so `'\uD800'` and `'�'` are one text to equality, a
 * `Match`, the checker and the solver alike; any other value as it is.
 */
export const textIdentity = (value: unknown): unknown =>
  typeof value === 'string' ? wellFormed(value) : value

/** Whether one of `values` (or a nested array candidate) is text holding a NUL character. */
export const holdsNul = (values: ReadonlyArray<unknown>): boolean =>
  values.some(value =>
    Array.isArray(value) ? holdsNul(value) : typeof value === 'string' && value.includes('\u0000'),
  )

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

/**
 * The refusal of an operand an equality refuses whatever the others hold:
 * text holding a NUL, or NaN; candidates are looked into.
 */
export const refusedForEquality = (at: string, value: unknown): Refusal | undefined => {
  if (Array.isArray(value)) {
    for (const item of value) {
      const refused = refusedForEquality(at, item)
      if (refused !== undefined) return refused
    }
    return undefined
  }
  if (typeof value === 'string') return value.includes('\u0000') ? unportable(at) : undefined
  return Number.isNaN(value) ? unordered(at) : undefined
}
/** What an operator's result is, which decides the properties that may return an operand of it. */
export type ValueKind = 'number' | 'boolean' | 'text'

/**
 * An operator's descriptor: its id and its in-memory evaluator. A `Call`
 * holds the descriptor itself, so a page that uses one operator ships only
 * that operator's evaluator. What it keeps is in `opProperties`.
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
  readonly returns: ValueKind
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

/** A constant. */
export interface Lit {
  readonly _tag: 'Lit'
  readonly value: unknown
}

/**
 * The identity a fold or a list write gives the element it binds. A bound
 * `Path` names it, so no field name of the environment is reserved and
 * nothing is renamed when terms compose; a reader holds the element under
 * `slot`, which no path a Schema field spells can reach.
 */
export interface Binder {
  readonly slot: symbol
}

/** A new binder, distinct from every other. */
export const binder = (): Binder => ({ slot: Symbol('element') })

/**
 * A read at `segments`, typed by the Schema it was built from: of the
 * environment, or, where `bound` is set, of the element that binder holds.
 */
export interface PathNode {
  readonly _tag: 'Path'
  readonly segments: ReadonlyArray<string>
  readonly ast: Option.Option<SchemaAST.AST>
  readonly bound?: Binder | undefined
}

/** An operator applied to arguments. */
export interface Call {
  readonly _tag: 'Call'
  readonly op: AnyOp
  readonly args: ReadonlyArray<Node>
}

/** A two-way choice on a boolean; a null condition gives null. */
export interface If {
  readonly _tag: 'If'
  readonly cond: Node
  readonly then: Node
  readonly otherwise: Node
}

/**
 * A choice on a value among literal cases. With no `otherwise`, the cases
 * cover every value the Schema of `on` allows and a null `on` gives null;
 * with one, it takes null and every value no case names. A subject holding
 * a NUL is refused (`unportable`).
 */
export interface Match {
  readonly _tag: 'Match'
  readonly on: Node
  readonly cases: ReadonlyArray<readonly [value: string, then: Node]>
  readonly otherwise: Option.Option<Node>
}

/** One implementation of a foreign operation. */
export interface ForeignImplementation {
  /**
   * The operation on argument values, after its null rule. It returns a
   * value, null, or a `Node.Refusal`; a throw is refused as `failed`.
   */
  readonly run: (args: ReadonlyArray<unknown>, foreign?: ForeignImplementations) => unknown
}

/**
 * The implementations a reader is given, by `id@version` (`Node.foreignName`),
 * so two versions of one operation each have theirs.
 */
export type ForeignImplementations = Readonly<Record<string, ForeignImplementation>>

/**
 * Arbitrary code no reader can see into. It declares what it reads (none:
 * everything), runs in evaluation with the caller's foreign implementations,
 * and leaves every static reader undecided.
 */
export interface Opaque {
  readonly _tag: 'Opaque'
  readonly name: string
  readonly reads: Option.Option<ReadonlyArray<ReadonlyArray<string>>>
  readonly run: (env: unknown, foreign: ForeignImplementations) => unknown
}

/** The question a `Rows` node asks of each element. */
export type RowsFold =
  | 'any'
  | 'every'
  | 'count'
  | 'sum'
  | 'min'
  | 'max'
  | 'reduce'
  | 'find'
  | 'keep'
  | 'patch'

/**
 * What a `Rows` node asks its question of: the elements of a list the
 * environment holds (`List`), or the rows of another kind pointing at the row
 * `of` reads through `relation` (`Related`), held under that row at the
 * segment `<relation>` as `{ rows, whole }`, where `whole` says whether these
 * are all of them.
 */
export type RowsOver = Data.TaggedEnum<{
  List: { readonly list: Node }
  Related: {
    readonly of: Node
    readonly relation: string
    readonly cardinality?: 'one' | 'optional' | 'many'
  }
}>

export const RowsOver = Data.taggedEnum<RowsOver>()

/** The segment under a row at which the rows pointing at it through `relation` are held. */
export const relatedSegment = (relation: string): string => `<${relation}`

/** How a reader evaluates a body, shows a value, and keeps a `Rows` node it cannot decide. */
export interface RowsReader<T> {
  readonly judge: (node: Node, env: unknown) => T
  readonly known: (judged: T) => Option.Option<unknown>
  readonly value: (value: unknown) => T
  readonly kept: (rows: Rows, source: T, outer: unknown) => T
}

/**
 * The question a `Rows` node asks, as a `Call` holds its `Op`: its name, by
 * which every static reader's table is keyed, and the reference reading of
 * it, concrete evaluation and partial judgement. A page carries only the
 * folds it builds.
 */
export interface Fold {
  readonly id: RowsFold
  readonly evaluate: (
    rows: Rows,
    source: unknown,
    env: unknown,
    at: (node: Node, env: unknown) => unknown,
    foreign?: ForeignImplementations,
  ) => unknown
  readonly judge: <T>(
    rows: Rows,
    partialEnv: unknown,
    reader: RowsReader<T>,
    lookup: (segments: ReadonlyArray<string>) => Option.Option<unknown>,
    foreign?: ForeignImplementations,
  ) => T
}

/**
 * One question asked of each element of a list, or each related row: whether
 * any or every one passes `where`, how many do, the sum, least or greatest of
 * `value` over those that do, the first that does (`find`), the ones that do
 * (`keep`), or each that does changed by `set` (`patch`). `where`, `value`
 * and `set` read the element through paths bound to `binder`; an element
 * passes only where `where` is true.
 */
export interface Rows {
  readonly _tag: 'Rows'
  readonly fold: Fold
  readonly over: RowsOver
  readonly where: Option.Option<Node>
  readonly value: Option.Option<Node>
  readonly set: ReadonlyArray<readonly [field: string, value: Node]>
  /** The custom operation a `reduce` fold combines its elements' values with. */
  readonly op?: ForeignOp | undefined
  /** The binder the body's reads of the element name. */
  readonly binder: Binder
}

export type Node = Lit | PathNode | Call | If | Match | Opaque | Rows

export const { Lit, Path, Call, If, Match, Opaque, Rows, $match, $is } = Data.taggedEnum<Node>()

/** The node a `Rows` node asks its question of: the list, or the row the related rows point at. */
export const rowsSource = (over: RowsOver): Node =>
  RowsOver.$match(over, { List: ({ list }) => list, Related: ({ of }) => of })

/** `rows` with its source passed through `source` and each node of its body through `body`. */
export const mapRows = (
  rows: Rows,
  source: (node: Node) => Node,
  body: (node: Node) => Node,
): Rows =>
  Rows({
    fold: rows.fold,
    over: RowsOver.$match(rows.over, {
      List: ({ list }) => RowsOver.List({ list: source(list) }),
      Related: ({ of, relation, cardinality }) =>
        RowsOver.Related({
          of: source(of),
          relation,
          ...(cardinality === undefined ? {} : { cardinality }),
        }),
    }),
    where: Option.map(rows.where, body),
    value: Option.map(rows.value, body),
    set: rows.set.map(([field, value]) => [field, body(value)] as const),
    ...(rows.op === undefined ? {} : { op: rows.op }),
    binder: rows.binder,
  })

/** The nodes of a `Rows` body: its test, its value and what `set` writes. */
export const rowsBody = (rows: Rows): ReadonlyArray<Node> => [
  ...Option.toArray(rows.where),
  ...Option.toArray(rows.value),
  ...rows.set.map(([, value]) => value),
]

/** The element a reader holds in `env` for `binder`, where it holds one. */
export const held = (env: unknown, binder: Binder): Option.Option<unknown> =>
  env !== null && typeof env === 'object' && Object.hasOwn(env, binder.slot)
    ? Option.some((env as Readonly<Record<symbol, unknown>>)[binder.slot])
    : Option.none()

/**
 * The element `binder` holds in `env`, which a bound path reads; throws where
 * the environment holds none, as for a reference outside every fold that
 * binds it (a malformed term).
 */
export const element = (env: unknown, binder: Binder): unknown =>
  Option.getOrThrowWith(held(env, binder), escaped)

/** The error of a bound read outside every fold or write that binds it. */
export const escaped = (): Error =>
  new Error('[metakit] a path bound to an element was read outside the fold or write that binds it')

/** The binder of a read in `node` that no fold or write inside `node` holds: none where `node` is closed. */
export const unbound = (node: Node): Option.Option<Binder> => {
  const visit = (current: Node, scope: ReadonlyArray<Binder>): Option.Option<Binder> =>
    $match(current, {
      Lit: () => Option.none(),
      Path: ({ bound }) =>
        bound !== undefined && !scope.includes(bound) ? Option.some(bound) : Option.none(),
      Call: ({ args }) => first(args, arg => visit(arg, scope)),
      If: ({ cond, then, otherwise }) => first([cond, then, otherwise], part => visit(part, scope)),
      Match: ({ on, cases, otherwise }) =>
        first([on, ...cases.map(([, arm]) => arm), ...Option.toArray(otherwise)], part =>
          visit(part, scope),
        ),
      Opaque: () => Option.none(),
      Rows: rows =>
        Option.orElse(visit(rowsSource(rows.over), scope), () =>
          first(rowsBody(rows), part => visit(part, [...scope, rows.binder])),
        ),
    })
  return visit(node, [])
}

const first = <A>(
  items: ReadonlyArray<A>,
  find: (item: A) => Option.Option<Binder>,
): Option.Option<Binder> => {
  for (const item of items) {
    const found = find(item)
    if (Option.isSome(found)) return found
  }
  return Option.none()
}

const identities = new WeakMap<object, number>() // state: numbers an object for the keys of this copy only, weakly held; a key that names one is a value of one process (rule 9), and two copies number apart and never compare keys
let nextIdentity = 0 // state: the next number of `identities`; nothing a caller writes or names, and a number is read only through a key of the copy that gave it

const identityOf = (value: object): number => {
  let id = identities.get(value)
  if (id === undefined) {
    nextIdentity += 1
    id = nextIdentity
    identities.set(value, id)
  }
  return id
}

const isPlain = (value: object): boolean => {
  const proto: unknown = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

/** A literal's key: by content for JSON-shaped values, by identity for everything else. */
const litKey = (value: unknown): string => {
  if (value === null || value === undefined) return 'null'
  if (typeof value === 'number') return `number:${value === 0 ? '0' : String(value)}`
  if (typeof value === 'bigint') return `bigint:${value}`
  if (typeof value === 'string' || typeof value === 'boolean') {
    return `${typeof value}:${JSON.stringify(value)}`
  }
  if (typeof value === 'symbol') {
    throw new Error(
      '[metakit] a literal cannot hold a symbol; a Lit node built by hand with one has no key',
    )
  }
  if (Array.isArray(value)) return `[${value.map(litKey).join(',')}]`
  if (typeof value === 'object' && isPlain(value)) {
    return `{${Object.keys(value)
      .sort()
      .map(k => `${JSON.stringify(k)}:${litKey((value as Record<string, unknown>)[k])}`)
      .join(',')}}`
  }
  return `ref#${identityOf(value)}`
}

/** An operator's name in a key: a foreign one's with its version, so two versions are two terms. */
const opKey = (op: AnyOp): string => (isForeign(op) ? foreignName(op) : op.id)

/**
 * A string equal for two nodes exactly when they are the same term: the key
 * by which partial evaluation removes duplicates and the checkers name terms.
 * Two opaque nodes are one term only when they share their function.
 *
 * A bound read is written as its distance, `^n`, the folds between it and
 * the one that binds it, so two folds that differ only in their binder have
 * one key wherever they sit; a read whose binder is outside `node` is
 * `^#id`, a value of this process, as an opaque node's key is.
 */
export const key = (node: Node): string => keyWithin(node, [])

/** `node`'s key as a part of a term whose folds around it bind `scope`, innermost last. */
export const keyWithin = (node: Node, scope: ReadonlyArray<Binder>): string => {
  const at = (current: Node): string => keyWithin(current, scope)
  return $match(node, {
    Lit: ({ value }) => litKey(value),
    Path: ({ segments, bound }) => {
      const read = JSON.stringify(segments)
      if (bound === undefined) return `$${read}`
      const index = scope.lastIndexOf(bound)
      return index === -1 ? `^#${identityOf(bound)}${read}` : `^${scope.length - 1 - index}${read}`
    },
    Call: ({ op, args }) => `${opKey(op)}(${args.map(at).join(',')})`,
    If: ({ cond, then, otherwise }) => `if(${at(cond)},${at(then)},${at(otherwise)})`,
    Match: ({ on, cases, otherwise }) =>
      `match(${at(on)},${cases.map(([value, then]) => `${JSON.stringify(value)}:${at(then)}`).join(',')}${Option.match(
        otherwise,
        { onNone: () => '', onSome: rest => `,_:${at(rest)}` },
      )})`,
    Opaque: ({ name, run }) => `opaque#${identityOf(run)}:${name}`,
    Rows: rows => {
      const inner = [...scope, rows.binder]
      const body = (part: Node): string => keyWithin(part, inner)
      return `rows.${rows.fold.id}(${RowsOver.$match(rows.over, {
        List: ({ list }) => at(list),
        Related: ({ of, relation }) => `${at(of)}${JSON.stringify(relatedSegment(relation))}`,
      })};${Option.match(rows.where, { onNone: () => '', onSome: body })};${Option.match(
        rows.value,
        { onNone: () => '', onSome: body },
      )};${rows.set.map(([field, value]) => `${JSON.stringify(field)}:${body(value)}`).join(',')}${rows.op === undefined ? '' : `;${foreignName(rows.op)}`})`
    },
  })
}

/** `node` with `free` applied to every read of the environment; a bound read is left as it is. */
const mapFree = (
  node: Node,
  free: (path: PathNode) => Node,
  opaque: (node: Opaque) => Node,
): Node => {
  const visit = (current: Node): Node =>
    $match(current, {
      Lit: lit => lit,
      Path: path => (path.bound === undefined ? free(path) : path),
      Call: ({ op, args }) => Call({ op, args: args.map(visit) }),
      If: ({ cond, then, otherwise }) =>
        If({ cond: visit(cond), then: visit(then), otherwise: visit(otherwise) }),
      Match: ({ on, cases, otherwise }) =>
        Match({
          on: visit(on),
          cases: cases.map(([v, b]) => [v, visit(b)] as const),
          otherwise: Option.map(otherwise, visit),
        }),
      Opaque: opaque,
      Rows: rows => mapRows(rows, visit, visit),
    })
  return visit(node)
}

/** Prefix every read of the environment (and `Opaque` read/env) inside `node` with `segments`. */
export const prefix = (node: Node, segments: ReadonlyArray<string>): Node =>
  segments.length === 0
    ? node
    : mapFree(
        node,
        path => Path({ segments: [...segments, ...path.segments], ast: path.ast }),
        ({ name, reads, run }) =>
          Opaque({
            name,
            reads: Option.map(reads, list => list.map(s => [...segments, ...s])),
            run: (env, foreign) => {
              let sub: unknown = env
              for (const seg of segments) {
                if (
                  sub === null ||
                  sub === undefined ||
                  typeof sub !== 'object' ||
                  !Object.hasOwn(sub, seg)
                ) {
                  return undefined
                }
                sub = (sub as Record<string, unknown>)[seg]
              }
              return run(keepSlots(env, sub), foreign)
            },
          }),
      )

/** `sub` holding the elements `env` holds under binders' slots, which a prefix must not drop. */
const keepSlots = (env: unknown, sub: unknown): unknown => {
  if (env === null || typeof env !== 'object') return sub
  const slots = Object.getOwnPropertySymbols(env)
  if (slots.length === 0 || sub === null || typeof sub !== 'object' || !isPlain(sub)) return sub
  const kept: Record<PropertyKey, unknown> = { ...sub }
  for (const slot of slots) kept[slot] = (env as Record<symbol, unknown>)[slot]
  return kept
}

/** Every read of the environment in `node` passed through `path`; a bound read is left as it is. */
export const mapPaths = (node: Node, path: (node: PathNode) => Node): Node =>
  mapFree(node, path, o => o)

/** Substitute matching `Path` nodes using `replace`. */
export const substitutePaths = (
  node: Node,
  replace: (segments: ReadonlyArray<string>) => Option.Option<Node>,
): Node => mapPaths(node, path => Option.getOrElse(replace(path.segments), () => path))
