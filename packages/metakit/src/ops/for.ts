/**
 * Compile-time iteration over shapes known when the term is built: constant
 * tables, fixed `Schema.Tuple` expressions, literal integer ranges
 * (`For.range`), and `Schema.Struct` fields (`For.fields`).
 *
 * Every combination expands to ordinary primitive nodes (`bool.and`, `bool.or`,
 * `num.add`, `If`, `null.coalesce`) in a balanced tree, adding no node kind
 * and no operator. Build-time origins are kept in a side table outside
 * `Node.key`, hashes, and the codec.
 */
import { Option, SchemaAST } from 'effect'
import { absenceOf } from '../absence.js'
import { DEFAULT_LIMITS } from '../artifactLimits.js'
import * as Node from '../node.js'
import * as Path from '../path.js'
import type { Expr, Read } from '../path.js'
import * as ArrIndex from './arrIndex.js'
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

export const ForRangeTypeId: unique symbol = Symbol.for('metakit/ForRange')
export const ForFieldsTypeId: unique symbol = Symbol.for('metakit/ForFields')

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

/** The combinations `For` expands. */
export type ForCombination = 'every' | 'any' | 'count' | 'sum' | 'first'

/** One expanded entry recorded in a `ForOrigin`. */
export interface ForOriginEntry {
  readonly key: string | number
  readonly node: Node.Node
}

/** Build-time origin of a term expanded by `For` (documentation only, outside hashes and codec). */
export interface ForOrigin {
  readonly combination: ForCombination
  readonly sourceLabel: string
  readonly entries: ReadonlyArray<ForOriginEntry>
}

const origins = new WeakMap<Node.Node, ForOrigin>() // state: side table of build-time For origins keyed by expanded root node; documentation only, never part of Node.key, hashes, or codec

/** The `For` origin recorded for `node`, if it was built by a `For` combination. */
export const originOf = (node: Node.Node): Option.Option<ForOrigin> =>
  Option.fromUndefinedOr(origins.get(node))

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
  | ReadonlyArray<unknown>
  | Expr<never, ReadonlyArray<unknown> | null>

/** Reject `Schema.Array` and `Schema.TupleWithRest` expressions at the type level. */
type CheckSource<S> =
  S extends ForRange<number, number>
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

/**
 * Static inclusive integer range `[start, end]`, matching Effect's
 * `Array.range`. Both bounds must be literal safe integers with `start <= end`
 * and length within the node limit.
 */
export const range = <const Start extends number, const End extends number>(
  start: Start & LiteralInt<Start>,
  end: End & LiteralInt<End>,
): ForRange<Start, End> => {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) {
    throw new Error(
      `[metakit] For.range: start (${start}) and end (${end}) must be literal safe integers`,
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
  readonly label: string
  readonly items: ReadonlyArray<{ readonly key: string | number; readonly arg: unknown }>
  readonly nullableSource: Option.Option<Node.Node>
}

const resolveSource = (source: unknown, combination: ForCombination): ResolvedSource => {
  if (isForRange(source)) {
    const items: Array<{ readonly key: number; readonly arg: unknown }> = []
    for (let value = source.start, index = 0; value <= source.end; value++, index++) {
      items.push({ key: index, arg: { each: value, index } })
    }
    return { label: `range(${source.start}..${source.end})`, items, nullableSource: Option.none() }
  }
  if (isForFields(source)) {
    return {
      label: source.label,
      items: source.entries.map(({ name, each }) => ({
        key: name,
        arg: { name, each },
      })),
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
    const items: Array<{ readonly key: number; readonly arg: unknown }> = []
    for (let index = 0; index < tupleAst.elements.length; index++) {
      // cast: source is verified to be a tuple Path of length tupleAst.elements.length
      const each = ArrIndex.at(source as Expr<never, ReadonlyArray<unknown>>, index as never)
      items.push({ key: index, arg: { each, index } })
    }
    return {
      label: Path.format(node.segments),
      items,
      nullableSource: absenceOf(node.ast.value).mayBeAbsent ? Option.some(node) : Option.none(),
    }
  }
  if (Array.isArray(source)) {
    if (source.length > DEFAULT_LIMITS.maxNodes) {
      throw new Error(
        `[metakit] For.${combination}: table(${source.length}) has ${source.length} elements, exceeding the ${DEFAULT_LIMITS.maxNodes}-node limit`,
      )
    }
    return {
      label: `table(${source.length})`,
      items: source.map((each, index) => ({ key: index, arg: { each, index } })),
      nullableSource: Option.none(),
    }
  }
  throw new Error(
    `[metakit] For.${combination}: unsupported source; expected a constant array, a fixed Schema.Tuple path, For.range, or For.fields`,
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
const balanced = (op: Node.Op, empty: unknown, nodes: ReadonlyArray<Node.Node>): Node.Node => {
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
  combine: (nodes: ReadonlyArray<Node.Node>) => Node.Node,
): Node.Node => {
  const resolved = resolveSource(source, combination)
  const entries: Array<ForOriginEntry> = []
  const nodes: Array<Node.Node> = []
  for (const item of resolved.items) {
    const node = toNode(body(item.arg))
    entries.push({ key: item.key, node })
    nodes.push(node)
  }
  const combined = combine(nodes)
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
  origins.set(root, {
    combination,
    sourceLabel: resolved.label,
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
