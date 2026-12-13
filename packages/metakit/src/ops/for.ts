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
import { Option, type Schema } from 'effect'
import { DEFAULT_LIMITS } from '../artifactLimits.js'
import { recordOrigin, type ForCombination, type ForOriginEntry } from '../forOrigin.js'
import * as Node from '../node.js'
import type { Expr } from '../path.js'
import { appendOp } from './arrOps.js'
import * as Bool from './bool.js'
import {
  isExpr,
  toNode,
  wrap,
  type ExprInput,
  type NullOf,
  type UnionToIntersection,
  type ValueOfInput,
} from './core.js'
import {
  resolveSource,
  type CheckSource,
  type ForEntry,
  type ForEnv,
  type ForSource,
} from './forSource.js'
import * as Opt from './optOps.js'
import * as Num from './num.js'

export {
  ForOriginSource,
  originOf,
  type ForCombination,
  type ForOrigin,
  type ForOriginEntry,
} from '../forOrigin.js'
export {
  fields,
  ForFieldsTypeId,
  ForRangeTypeId,
  ForTableTypeId,
  range,
  table,
  type ForEntry,
  type ForEnv,
  type ForFields,
  type ForRange,
  type ForSource,
  type ForTable,
} from './forSource.js'

/** `null` when a `For` tuple expression source may itself evaluate to null. */
type SourceNull<S> = S extends Expr<never, infer A> ? (null extends A ? null : never) : never

/** Intersect all required environments when a `For` body returns a union of `Expr`s or literals. */
type InputEnv<R> = R extends Expr<infer Env, unknown> ? Env : never
type BodyEnv<R> = [InputEnv<R>] extends [never] ? unknown : UnionToIntersection<InputEnv<R>>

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
