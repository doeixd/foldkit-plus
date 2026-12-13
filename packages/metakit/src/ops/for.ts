/**
 * Compile-time iteration over shapes known when the term is built: constant
 * tables (named with `For.table`), fixed `Schema.Tuple` expressions, literal
 * integer ranges (`For.range`), and `Schema.Struct` fields (`For.fields`).
 *
 * Every combination expands to ordinary nodes (`bool.and`, `bool.or`,
 * `num.add`, `If`, `null.coalesce`, `arr.append`, a declared operation),
 * adding no node kind and no operator. Where each expansion came from is kept
 * in the side table of `forOrigin.ts`, outside `Node.key`, hashes and the codec.
 */
import { Option, SchemaAST, type Schema } from 'effect'
import { absenceOf } from '../absence.js'
import { DEFAULT_LIMITS } from '../artifactLimits.js'
import {
  ForOriginSource,
  recordOrigin,
  type ForCombination,
  type ForOriginEntry,
} from '../forOrigin.js'
import * as Node from '../node.js'
import * as Path from '../path.js'
import type { Expr, Read } from '../path.js'
import * as ArrIndex from './arrIndex.js'
import { appendOp } from './arrOps.js'
import * as Bool from './bool.js'
import {
  isExpr,
  toNode,
  wrap,
  type EnvOfInput,
  type ExprInput,
  type NullOf,
  type UnionToIntersection,
  type ValueOfInput,
} from './core.js'
import { present } from '../schemaAdmits.js'
import * as Opt from './optOps.js'
import * as Num from './num.js'

export {
  ForOriginSource,
  originOf,
  type ForCombination,
  type ForOrigin,
  type ForOriginEntry,
} from '../forOrigin.js'

export const ForRangeTypeId: unique symbol = Symbol.for('metakit/ForRange')
export const ForFieldsTypeId: unique symbol = Symbol.for('metakit/ForFields')
export const ForTableTypeId: unique symbol = Symbol.for('metakit/ForTable')

/** A constant table with the name the printer gives it, built by `For.table`. */
export interface ForTable<T extends ReadonlyArray<unknown>> {
  readonly [ForTableTypeId]: true
  readonly name: string
  readonly values: T
}

/** A static inclusive integer range `[start, end]` built by `For.range`. */
export interface ForRange<Start extends number, End extends number> {
  readonly [ForRangeTypeId]: true
  readonly start: Start
  readonly end: End
}

/** Declared fields of a `Schema.Struct` path built by `For.fields`. */
export interface ForFields<in Env, out A extends Readonly<Record<string, unknown>>> {
  readonly [ForFieldsTypeId]: {
    readonly env: (env: Env) => void
    readonly record: () => A
  }
  readonly path: Path.Path<Env, A>
  readonly entries: ReadonlyArray<{
    readonly name: string
    readonly each: Path.PathAccessor<Env, unknown>
  }>
  readonly label: string
}

/** Only a literal integer number; rejects widened `number`. */
type LiteralInt<N extends number> = number extends N ? never : N

/** Build the union of `{ each, index }` pairs for small non-negative inclusive ranges `0..64`. */
type BuildRange<
  Start extends number,
  End extends number,
  Cursor extends ReadonlyArray<unknown> = [],
  Started extends boolean = false,
  Idx extends ReadonlyArray<unknown> = [],
  Acc = never,
> = Cursor['length'] extends 65
  ? { readonly each: number; readonly index: number }
  : Started extends true
    ? Cursor['length'] extends End
      ? Acc | { readonly each: Cursor['length']; readonly index: Idx['length'] }
      : BuildRange<
          Start,
          End,
          [...Cursor, unknown],
          true,
          [...Idx, unknown],
          Acc | { readonly each: Cursor['length']; readonly index: Idx['length'] }
        >
    : Cursor['length'] extends Start
      ? Cursor['length'] extends End
        ? { readonly each: Cursor['length']; readonly index: 0 }
        : BuildRange<
            Start,
            End,
            [...Cursor, unknown],
            true,
            [unknown],
            { readonly each: Cursor['length']; readonly index: 0 }
          >
      : BuildRange<Start, End, [...Cursor, unknown], false, [], never>

type ConstantEntries<T extends ReadonlyArray<unknown>> = T extends unknown
  ? number extends T['length']
    ? { readonly each: T[number]; readonly index: number }
    : {
        [I in keyof T & `${number}`]: {
          readonly each: T[I]
          readonly index: I extends `${infer N extends number}` ? N : never
        }
      }[keyof T & `${number}`]
  : never

type TupleExprEntries<Env, T extends ReadonlyArray<unknown>, Null> = number extends T['length']
  ? never
  : {
      [I in keyof T & `${number}`]: {
        readonly each: Expr<Env, Read<T[I]> | Null>
        readonly index: I extends `${infer N extends number}` ? N : never
      }
    }[keyof T & `${number}`]

type FieldsEntries<Env, A> = {
  [K in keyof A & string]: {
    readonly name: K
    readonly each: Path.PathAccessor<Env, A[K]>
  }
}[keyof A & string]

/** Any source accepted by `For` combinations. */
export type ForSource =
  | ForRange<number, number>
  | ForFields<never, Readonly<Record<string, unknown>>>
  | ForTable<ReadonlyArray<unknown>>
  | ReadonlyArray<unknown>
  | Expr<never, ReadonlyArray<unknown> | null>

/** Reject `Schema.Array` and `Schema.TupleWithRest` expressions at the type level. */
type CheckSource<S> = S extends ForRange<number, number> | ForTable<ReadonlyArray<unknown>>
  ? S
  : S extends ForFields<never, Readonly<Record<string, unknown>>>
    ? S
    : S extends Expr<never, infer A>
      ? NonNullable<A> extends ReadonlyArray<unknown>
        ? number extends NonNullable<A>['length']
          ? never
          : S
        : never
      : S extends ReadonlyArray<unknown>
        ? S
        : never

/** The argument passed to a `For` body for each position of `S`. */
export type ForEntry<S> =
  S extends ForRange<infer Start, infer End>
    ? BuildRange<Start, End>
    : S extends ForTable<infer T>
      ? ConstantEntries<T>
      : S extends ForFields<infer Env, infer A>
        ? FieldsEntries<Env, A>
        : S extends Expr<infer Env, infer A>
          ? NonNullable<A> extends ReadonlyArray<unknown>
            ? TupleExprEntries<Env, NonNullable<A>, null extends A ? null : never>
            : never
          : S extends ReadonlyArray<unknown>
            ? ConstantEntries<S>
            : never

/** The environment required by iterating `S`. */
export type ForEnv<S> =
  S extends ForRange<number, number>
    ? unknown
    : S extends ForFields<infer Env, Readonly<Record<string, unknown>>>
      ? Env
      : S extends Expr<infer Env, unknown>
        ? Env
        : unknown

/** Constrain `For.fields` to paths whose value is a non-array, non-index-signature struct. */
type StructPath<P> =
  P extends Path.Path<infer Env, infer A>
    ? [A] extends [ReadonlyArray<unknown>]
      ? never
      : [A] extends [Readonly<Record<string, unknown>>]
        ? string extends keyof A
          ? never
          : Path.Path<Env, A>
        : never
    : never

/** `null` when a `For` tuple expression source may itself evaluate to null. */
type SourceNull<S> = S extends Expr<never, infer A> ? (null extends A ? null : never) : never

/** Intersect all required environments when a `For` body returns a union of `Expr`s or literals. */
type InputEnv<R> = R extends Expr<infer Env, unknown> ? Env : never
type BodyEnv<R> = [InputEnv<R>] extends [never] ? unknown : UnionToIntersection<InputEnv<R>>

const isForRange = (value: unknown): value is ForRange<number, number> =>
  typeof value === 'object' && value !== null && ForRangeTypeId in value

const isForFields = (
  value: unknown,
): value is ForFields<unknown, Readonly<Record<string, unknown>>> =>
  typeof value === 'object' && value !== null && ForFieldsTypeId in value

const isForTable = (value: unknown): value is ForTable<ReadonlyArray<unknown>> =>
  typeof value === 'object' && value !== null && ForTableTypeId in value

/**
 * Static inclusive integer range `[start, end]`, matching Effect's
 * `Array.range`. Both bounds must be literal safe integers with `start <= end`
 * and length within the node limit. A computed end makes a list whose length
 * is data: fold it with `Arr`'s folds.
 */
export const range = <const Start extends number, const End extends number>(
  start: Start & LiteralInt<Start>,
  end: End & LiteralInt<End>,
): ForRange<Start, End> => {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) {
    throw new Error(
      `[metakit] For.range: start (${String(start)}) and end (${String(end)}) must be literal safe integers; a range with a computed end is a list whose length is data, so fold it with Arr.every / Arr.any`,
    )
  }
  if (start > end) {
    throw new Error(`[metakit] For.range: start (${start}) must be <= end (${end})`)
  }
  const length = end - start + 1
  if (length > DEFAULT_LIMITS.maxNodes) {
    throw new Error(
      `[metakit] For.range: range ${start}..${end} has ${length} elements, exceeding the ${DEFAULT_LIMITS.maxNodes}-node limit`,
    )
  }
  return Object.freeze({ [ForRangeTypeId]: true as const, start, end })
}

/**
 * A constant table with a name: `For.any(For.table('lines', LINES), …)`
 * iterates `LINES` as a bare table does, and `Expr.show` prints the iteration
 * as one over `lines`. The name is documentation only, outside every hash.
 */
export const table = <const T extends ReadonlyArray<unknown>>(
  name: string,
  values: T,
): ForTable<T> => {
  if (name.trim().length === 0) throw new Error('[metakit] For.table: the name must not be empty')
  return Object.freeze({ [ForTableTypeId]: true as const, name, values })
}

/**
 * Iterate the declared fields of a `Schema.Struct` path accessor as
 * `{ name, each }`. Throws if `recordPath` is not a path whose Schema is a
 * single `Schema.Struct`.
 */
export const fields = <P extends Path.Path<never, Readonly<Record<string, unknown>>>>(
  recordPath: P & StructPath<P>,
): P extends Path.Path<infer Env, infer A extends Readonly<Record<string, unknown>>>
  ? ForFields<Env, A>
  : never => {
  const path: Path.Path<never, Readonly<Record<string, unknown>>> = recordPath
  if (!Path.isPath(path) || Option.isNone(path.ast)) {
    throw new Error(
      '[metakit] For.fields: expected a Path whose Schema is a Schema.Struct; got a value with no struct Schema',
    )
  }
  const rawAst = path.ast.value
  if (!SchemaAST.isObjects(rawAst) || rawAst.indexSignatures.length > 0) {
    throw new Error(`[metakit] For.fields: "${Path.format(path.segments)}" is not a Schema.Struct`)
  }
  const structAst = rawAst
  const entries: Array<{
    readonly name: string
    readonly each: Path.PathAccessor<never, unknown>
  }> = []
  for (const prop of structAst.propertySignatures) {
    if (typeof prop.name !== 'string') continue
    const childAst = Option.some(prop.type)
    const childPath = Path.compose(path, Path.field(prop.name, childAst))
    entries.push({
      name: prop.name,
      each: Path.reroot<never, unknown>(childPath, childAst),
    })
  }
  const result: ForFields<never, Readonly<Record<string, unknown>>> = Object.freeze({
    // cast: phantom brand carrying Env and A only at the type level
    [ForFieldsTypeId]: undefined as never,
    path,
    entries: Object.freeze(entries),
    label: `fields(${Path.format(path.segments)})`,
  })
  // cast: P is already constrained to Path<Env, A>, matching the conditional return type
  return result as never
}

interface ResolvedSource {
  /** The source's text in a message. */
  readonly label: string
  readonly source: ForOriginSource
  readonly items: ReadonlyArray<Item>
  readonly nullableSource: Option.Option<Node.Node>
}

/** One position: its key, the `each` the body is given, and the body's whole argument. */
interface Item {
  readonly key: string | number
  readonly each: unknown
  readonly arg: unknown
}

/** A constant table's positions, refused before any body runs where it has more than a term's greatest number of nodes. */
const tableItems = (
  values: ReadonlyArray<unknown>,
  label: string,
  combination: ForCombination,
): ResolvedSource['items'] => {
  if (values.length > DEFAULT_LIMITS.maxNodes) {
    throw new Error(
      `[metakit] For.${combination}: ${label} has ${values.length} elements, exceeding the ${DEFAULT_LIMITS.maxNodes}-node limit`,
    )
  }
  return values.map((each, index) => ({ key: index, each, arg: { each, index } }))
}

const resolveSource = (source: unknown, combination: ForCombination): ResolvedSource => {
  if (isForRange(source)) {
    const items: Array<Item> = []
    for (let value = source.start, index = 0; value <= source.end; value++, index++) {
      items.push({ key: index, each: value, arg: { each: value, index } })
    }
    return {
      label: `range(${source.start}..${source.end})`,
      source: ForOriginSource.Range({ start: source.start, end: source.end }),
      items,
      nullableSource: Option.none(),
    }
  }
  if (isForFields(source)) {
    return {
      label: source.label,
      source: ForOriginSource.Fields({ of: source.path.node }),
      items: source.entries.map(({ name, each }) => ({ key: name, each, arg: { name, each } })),
      nullableSource: Option.none(),
    }
  }
  if (isForTable(source)) {
    return {
      label: source.name,
      source: ForOriginSource.Table({
        name: Option.some(source.name),
        of: Node.Lit({ value: source.values }),
      }),
      items: tableItems(source.values, source.name, combination),
      nullableSource: Option.none(),
    }
  }
  if (isExpr(source)) {
    const node = source.node
    if (!Node.$is('Path')(node) || Option.isNone(node.ast)) {
      throw new Error(
        `[metakit] For.${combination}: expression has no fixed Schema.Tuple; use Arr.every / Arr.any for dynamic lists`,
      )
    }
    const members = present(node.ast.value)
    const arrays = members.filter(SchemaAST.isArrays)
    if (arrays.length !== 1 || members.length !== 1) {
      throw new Error(
        `[metakit] For.${combination}: "${Path.format(node.segments)}" is not a fixed Schema.Tuple; use Arr.every / Arr.any for lists`,
      )
    }
    const tupleAst = arrays[0]!
    if (tupleAst.rest.length > 0) {
      throw new Error(
        `[metakit] For.${combination}: "${Path.format(node.segments)}" is a variable-length list or tuple with rest; use Arr.every / Arr.any instead`,
      )
    }
    const items: Array<Item> = []
    for (let index = 0; index < tupleAst.elements.length; index++) {
      // cast: source is verified to be a tuple Path of length tupleAst.elements.length
      const each = ArrIndex.at(source as Expr<never, ReadonlyArray<unknown>>, index as never)
      items.push({ key: index, each, arg: { each, index } })
    }
    return {
      label: Path.format(node.segments),
      source: ForOriginSource.Tuple({ of: node }),
      items,
      nullableSource: absenceOf(node.ast.value).mayBeAbsent ? Option.some(node) : Option.none(),
    }
  }
  if (Array.isArray(source)) {
    const label = `table(${source.length})`
    return {
      label,
      source: ForOriginSource.Table({ name: Option.none(), of: Node.Lit({ value: source }) }),
      items: tableItems(source, label, combination),
      nullableSource: Option.none(),
    }
  }
  throw new Error(
    `[metakit] For.${combination}: unsupported source; expected a constant array, For.table, a fixed Schema.Tuple path, For.range, or For.fields`,
  )
}

/** Count nodes in `root`, stopping once `limit` is exceeded. */
const countNodesBounded = (root: Node.Node, limit: number): number => {
  let count = 0
  const stack: Array<Node.Node> = [root]
  while (stack.length > 0) {
    const current = stack.pop()!
    count++
    if (count > limit) return count
    Node.$match(current, {
      Lit: () => {},
      Path: () => {},
      Call: ({ args }) => {
        for (const arg of args) stack.push(arg)
      },
      If: ({ cond, then, otherwise }) => {
        stack.push(cond, then, otherwise)
      },
      Match: ({ on, cases, otherwise }) => {
        stack.push(on)
        for (const [, arm] of cases) stack.push(arm)
        if (Option.isSome(otherwise)) stack.push(otherwise.value)
      },
      Opaque: () => {},
      Rows: rows => {
        stack.push(Node.rowsSource(rows.over))
        for (const part of Node.rowsBody(rows)) stack.push(part)
      },
    })
  }
  return count
}

/** Balance binary `op` over `nodes` preserving leaf order, matching `Expr.all` / `Expr.any`. */
const balanced = (op: Node.AnyOp, empty: unknown, nodes: ReadonlyArray<Node.Node>): Node.Node => {
  if (nodes.length === 0) return Node.Lit({ value: empty })
  const join = (from: number, until: number): Node.Node => {
    if (until - from === 1) return nodes[from]!
    const middle = from + Math.floor((until - from) / 2)
    return Node.Call({ op, args: [join(from, middle), join(middle, until)] })
  }
  return join(0, nodes.length)
}

const expand = (
  combination: ForCombination,
  source: unknown,
  body: (entry: unknown) => ExprInput<never, unknown>,
  combine: (nodes: ReadonlyArray<Node.Node>, label: string) => Node.Node,
  operation: Option.Option<Node.ForeignOp> = Option.none(),
): Node.Node => {
  const resolved = resolveSource(source, combination)
  const entries: Array<ForOriginEntry> = []
  const nodes: Array<Node.Node> = []
  for (const item of resolved.items) {
    const node = toNode(body(item.arg))
    // A table's element is passed as written, so it may be no term; as a
    // literal node it is only compared by the printer, never evaluated or encoded.
    const each = isExpr(item.each) ? item.each.node : Node.Lit({ value: item.each })
    entries.push({ key: item.key, each, node })
    nodes.push(node)
  }
  const combined = combine(nodes, resolved.label)
  const guarded = Option.match(resolved.nullableSource, {
    onNone: () => combined,
    onSome: sourceNode =>
      Node.If({
        cond: Node.Call({
          op: Bool.notOp,
          args: [Node.Call({ op: Opt.isNullOp, args: [sourceNode] })],
        }),
        then: combined,
        otherwise: Node.Lit({ value: null }),
      }),
  })
  const count = countNodesBounded(guarded, DEFAULT_LIMITS.maxNodes)
  if (count > DEFAULT_LIMITS.maxNodes) {
    throw new Error(
      `[metakit] For.${combination}: expansion over ${resolved.label} exceeds the ${DEFAULT_LIMITS.maxNodes}-node limit (at least ${count} nodes)`,
    )
  }
  // A 1-element expansion returns the body's own node; clone it (preserving prototype) so recording the outer origin
  // neither clobbers an inner `For`'s origin nor creates a WeakMap cycle.
  const root: Node.Node =
    nodes.length === 1 && guarded === nodes[0]
      ? Object.assign(Object.create(Object.getPrototypeOf(guarded)), guarded)
      : guarded
  recordOrigin(root, {
    combination,
    operation,
    source: resolved.source,
    entries: Object.freeze(entries),
  })
  return root
}

/** Conjunction over a static shape, expanded to balanced `bool.and` (`true` when empty). */
export const every = <const S extends ForSource, R extends ExprInput<never, boolean | null>>(
  source: S & CheckSource<S>,
  body: (entry: ForEntry<S>) => R,
): Expr<ForEnv<S> & BodyEnv<R>, boolean | NullOf<R> | SourceNull<S>> =>
  wrap(
    expand('every', source, body as (entry: unknown) => ExprInput<never, unknown>, nodes =>
      balanced(Bool.andOp, true, nodes),
    ),
  )

/** Disjunction over a static shape, expanded to balanced `bool.or` (`false` when empty). */
export const any = <const S extends ForSource, R extends ExprInput<never, boolean | null>>(
  source: S & CheckSource<S>,
  body: (entry: ForEntry<S>) => R,
): Expr<ForEnv<S> & BodyEnv<R>, boolean | NullOf<R> | SourceNull<S>> =>
  wrap(
    expand('any', source, body as (entry: unknown) => ExprInput<never, unknown>, nodes =>
      balanced(Bool.orOp, false, nodes),
    ),
  )

/** Count of positions where `body` holds, expanded to balanced `num.add` of `If(body, 1, 0)` (`0` when empty). */
export const count = <const S extends ForSource, R extends ExprInput<never, boolean | null>>(
  source: S & CheckSource<S>,
  body: (entry: ForEntry<S>) => R,
): Expr<ForEnv<S> & BodyEnv<R>, number | NullOf<R> | SourceNull<S>> =>
  wrap(
    expand('count', source, body as (entry: unknown) => ExprInput<never, unknown>, nodes =>
      balanced(
        Num.addOp,
        0,
        nodes.map(cond =>
          Node.If({
            cond,
            then: Node.Lit({ value: 1 }),
            otherwise: Node.Lit({ value: 0 }),
          }),
        ),
      ),
    ),
  )

/** Sum of numeric `body` results over a static shape, expanded to balanced `num.add` (`0` when empty). */
export const sum = <const S extends ForSource, R extends ExprInput<never, number | null>>(
  source: S & CheckSource<S>,
  body: (entry: ForEntry<S>) => R,
): Expr<ForEnv<S> & BodyEnv<R>, number | NullOf<R> | SourceNull<S>> =>
  wrap(
    expand('sum', source, body as (entry: unknown) => ExprInput<never, unknown>, nodes =>
      balanced(Num.addOp, 0, nodes),
    ),
  )

/** First non-null `body` result over a static shape, expanded to balanced `null.coalesce` (`null` when empty). */
export const first = <const S extends ForSource, R extends ExprInput<never, unknown>>(
  source: S & CheckSource<S>,
  body: (entry: ForEntry<S>) => R,
): Expr<ForEnv<S> & BodyEnv<R>, ValueOfInput<R> | null> =>
  wrap(
    expand('first', source, body as (entry: unknown) => ExprInput<never, unknown>, nodes =>
      balanced(Opt.coalesceOp, null, nodes),
    ),
  )

/**
 * A tuple of `U` as long as `I`'s literal indexes count, or a list of `U`
 * where the positions are not counted in the type (a struct's fields).
 */
type Positions<U, I, Acc extends ReadonlyArray<unknown> = readonly []> = number extends I
  ? ReadonlyArray<U>
  : Acc['length'] extends I
    ? Positions<U, I, readonly [...Acc, U]>
    : Acc

/** What `For.tuple` over `S` gives when its body gives `U`. */
export type ForTuple<S, U> = [ForEntry<S>] extends [{ readonly index: number }]
  ? Positions<U, ForEntry<S>['index']>
  : ReadonlyArray<U>

/**
 * The body's results collected into a list, one element per position in the
 * source's order: `arr.append` of each onto the empty list. Typed as a tuple
 * of the union of the results, as long as the source, since one callback has
 * one return type. A refused result refuses the whole; a null one is held.
 */
export const tuple = <const S extends ForSource, R extends ExprInput<never, unknown>>(
  source: S & CheckSource<S>,
  body: (entry: ForEntry<S>) => R,
): Expr<ForEnv<S> & BodyEnv<R>, ForTuple<S, ValueOfInput<R>> | SourceNull<S>> =>
  wrap(
    expand(
      'tuple',
      source,
      body as (entry: unknown) => ExprInput<never, unknown>,
      (nodes, label) => {
        // A chain of appends is one deeper per position, and the codec holds a term to its depth.
        if (nodes.length >= DEFAULT_LIMITS.maxDepth) {
          throw new Error(
            `[metakit] For.tuple: ${label} has ${nodes.length} positions, past the ${DEFAULT_LIMITS.maxDepth - 1} a term ${DEFAULT_LIMITS.maxDepth} deep can collect`,
          )
        }
        return nodes.reduce<Node.Node>(
          (list, node) => Node.Call({ op: appendOp, args: [list, node] }),
          Node.Lit({ value: [] }),
        )
      },
    ),
  )

/** A declared operation `For.fold` combines with: two arguments, associative, with an identity on both sides. */
export interface FoldOperation {
  readonly descriptor: Node.ForeignOp & {
    readonly args: readonly [Schema.Top, Schema.Top]
    readonly result: Schema.Top
    readonly claims: {
      readonly associative: true | { readonly unlessRefused: true }
      readonly identity: { readonly value: unknown; readonly side: 'both' }
    }
  }
}

/**
 * The body's results combined by `operation`, a declared operation of two
 * arguments that claims to be associative and an identity on both sides: the
 * identity over no position, and otherwise `operation` balanced over the
 * results in the source's order, so no grouping changes the answer. As every
 * call, it is strict: a refused result refuses the whole. Throws where the
 * operation states neither claim.
 */
export const fold = <
  const S extends ForSource,
  O extends FoldOperation,
  R extends ExprInput<never, Schema.Schema.Type<O['descriptor']['result']> | null>,
>(
  source: S & CheckSource<S>,
  operation: O,
  body: (entry: ForEntry<S>) => R,
): Expr<
  ForEnv<S> & BodyEnv<R>,
  Schema.Schema.Type<O['descriptor']['result']> | NullOf<R> | SourceNull<S>
> => {
  const op: Node.ForeignOp = operation.descriptor
  const { associative, identity } = op.claims
  if (op.args?.length !== 2 || associative === undefined || identity?.side !== 'both') {
    throw new Error(
      `[metakit] For.fold: "${Node.foreignName(op)}" must claim associative and an identity on both sides: the identity is the answer over no position, and associativity makes the answer the same however the positions are grouped`,
    )
  }
  return wrap(
    expand(
      'fold',
      source,
      body as (entry: unknown) => ExprInput<never, unknown>,
      nodes => balanced(op, identity.value, nodes),
      Option.some(op),
    ),
  )
}
