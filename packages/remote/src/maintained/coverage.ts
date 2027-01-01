/**
 * Query coverage (Phase 4 Part B, Bout 4.14): whether a held query's rows
 * already contain every row an asked query would return (`asked.where ⇒ held.where`),
 * checked synchronously by `metakit`'s Tier 3 `Abstract.checkGoal`.
 *
 * Unknown means the client cannot prove coverage and must ask the server.
 */
import { Option, Result, Schema } from 'effect'
import type { AnyQuery } from 'foldkit-entity'
import { Bool, type Expr, Node, Path, Transition, Verdict } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import { checkReaderOptions, withValues, wrap } from '@doeixd/metakit/build'

const readInputPath = (
  input: Readonly<Record<string, unknown>>,
  path: ReadonlyArray<string>,
): Option.Option<unknown> => {
  let cursor: unknown = input
  for (const segment of path) {
    if (cursor === null || typeof cursor !== 'object' || !Object.hasOwn(cursor, segment)) {
      return Option.none()
    }
    cursor = (cursor as Readonly<Record<string, unknown>>)[segment]
  }
  return Option.some(cursor === undefined ? null : cursor)
}

/** `node` with what `input` gives in place of its reads; a value one cannot read leaves them all unbound, which may hold anything. */
const bound = (node: Node.Node, input: Readonly<Record<string, unknown>>): Node.Node =>
  Result.getOrElse(
    withValues(node, ({ segments }) =>
      segments[0] === 'input' && segments.length >= 2
        ? Option.map(readInputPath(input, segments.slice(1)), value => Node.Lit({ value }))
        : Option.none(),
    ),
    () => node,
  )

const rowToState = (
  node: Node.Node,
  inputNamespace: 'held' | 'asked',
  input?: Readonly<Record<string, unknown>>,
): Node.Node =>
  Node.mapPaths(input === undefined ? node : bound(node, input), path => {
    const [root, ...rest] = path.segments
    if (root === 'row') {
      return Node.Path({ segments: ['state', ...rest], ast: Option.none(), forms: path.forms })
    }
    if (root === 'input' && rest.length > 0) {
      // Keep unbound input parameters in distinct namespaces of the check's input
      // (input.held.x, input.asked.x) so they never alias each other when left unbound.
      return Node.Path({
        segments: ['input', inputNamespace, ...rest],
        ast: Option.none(),
        ...Node.placedRead(Node.SLICE_FORMS, path),
      })
    }
    return path
  })

const unboundInput = Schema.Record(Schema.String, Schema.Unknown)

const conjoinNodes = (nodes: ReadonlyArray<Node.Node>): Expr.Expr<any, boolean | null> => {
  if (nodes.length === 0) return wrap<any, boolean | null>(Node.Lit({ value: true }))
  let acc: Expr.Expr<any, boolean | null> = wrap<any, boolean | null>(nodes[0]!)
  for (let i = 1; i < nodes.length; i++) {
    acc = Bool.and(acc, wrap<any, boolean | null>(nodes[i]!))
  }
  return acc
}

export interface CoverageOptions {
  readonly heldInput?: Readonly<Record<string, unknown>> | undefined
  readonly askedInput?: Readonly<Record<string, unknown>> | undefined
  readonly foreign?: Expr.ReaderOptions['foreign'] | undefined
  /** What lets the checker bound a custom operation from its `monotone` claim (`Expr.RewritePolicy`). */
  readonly rewritePolicy?: Expr.ReaderOptions['rewritePolicy'] | undefined
}

/**
 * Whether every row matching `asked` is guaranteed to be included in `held`
 * (`asked.where ⇒ held.where`), checked over `entity.schema` via `Abstract.checkGoal`.
 *
 * - Different entities -> `Verdict.False()`.
 * - `held` has no `where` predicates -> `Verdict.True()` (holds all rows of that entity).
 * - Otherwise proves `asked.where ⇒ held.where`: `True` means covered, `False`
 *   means disjoint/contradictory (carrying, when the checker found one, the
 *   row and input it replayed), `Unknown` means ask the server.
 */
export const covers = (
  held: AnyQuery,
  asked: AnyQuery,
  options?: CoverageOptions,
): Verdict.Verdict<Abstract.Witness> => {
  const reader = checkReaderOptions(options)
  if (!reader.ok) throw reader.refusal
  if (held.entity.name !== asked.entity.name) {
    return Verdict.False()
  }
  if (held.where.length === 0) {
    return Verdict.True()
  }

  const heldNodes = held.where.map(p => rowToState(Path.nodeOf(p), 'held', options?.heldInput))
  const askedNodes = asked.where.map(p => rowToState(Path.nodeOf(p), 'asked', options?.askedInput))

  const heldExpr = conjoinNodes(heldNodes)
  const askedExpr = conjoinNodes(askedNodes)

  const stateSchema = held.entity.schema
  const noop = Transition.make({
    state: stateSchema,
    // An unbound parameter may hold anything: the checker reads it as unknown.
    input: Schema.Struct({ held: unboundInput, asked: unboundInput }),
    when: () => askedExpr,
    apply: () => [],
  })

  return Abstract.checkGoal(stateSchema, noop, {
    goal: heldExpr,
    foreign: reader.foreign,
    rewritePolicy: reader.rewritePolicy,
  })
}
