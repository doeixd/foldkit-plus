/**
 * What an expression's reads are relative to: the Schema or the record of
 * slices it was built over, checked against the Schema each read was built
 * from, so a root cannot be stated wrongly (eighth footprint pass, M1).
 */
import { Option, Schema, SchemaAST } from 'effect'
import { readsAt, type Reads } from './footprintWalk.js'
import * as Node from './node.js'
import { nodeOf } from './term.js'
import * as Path from './path.js'
import type { EnvOf, Expr } from './path.js'
import { Root } from './place.js'

/**
 * What an expression or a path is read over, as it was built: the state's
 * Schema (`Path.from(State)`), or the record of slices (`Expr.in({ state: State })`).
 */
export type Over = Schema.Top | Readonly<Record<string, Schema.Top>>

/** The Schemas field `name` of a value of `ast` may have: one per member of a union that declares it. */
const fieldAsts = (ast: SchemaAST.AST, name: string): ReadonlyArray<SchemaAST.AST> => {
  const current = SchemaAST.isSuspend(ast) ? ast.thunk() : ast
  const inner = Path.optionInner(current)
  if (Option.isSome(inner)) return fieldAsts(inner.value, name)
  if (SchemaAST.isUnion(current)) return current.types.flatMap(member => fieldAsts(member, name))
  if (!SchemaAST.isObjects(current)) return []
  const declared = current.propertySignatures.find(property => property.name === name)
  return declared !== undefined ? [declared.type] : current.indexSignatures.map(sig => sig.type)
}

/** Whether the Schema `ast` sits at `at` in a value of `rootAst`. */
const isAnchoredAt = (rootAst: SchemaAST.AST, at: ReadonlyArray<string>, ast: SchemaAST.AST) =>
  at
    .reduce<ReadonlyArray<SchemaAST.AST>>(
      (candidates, segment) => candidates.flatMap(candidate => fieldAsts(candidate, segment)),
      [rootAst],
    )
    .includes(ast)

/** Each read of the environment `node` makes: its segments, and the Schema root it was built from. */
const freeReads = (
  node: Node.Node,
  each: (segments: ReadonlyArray<string>, anchor: Node.PathRoot | undefined) => void,
): void => {
  const seen = new Set<Node.Node>()
  const visit = (current: Node.Node): void => {
    if (seen.has(current)) return
    seen.add(current)
    Node.$match(current, {
      Lit: () => {},
      Path: path => {
        if (path.bound === undefined) each(path.segments, path.root)
      },
      Call: ({ args }) => args.forEach(visit),
      If: ({ cond, then, otherwise }) => [cond, then, otherwise].forEach(visit),
      Match: ({ on, cases, otherwise }) => {
        visit(on)
        for (const [, arm] of cases) visit(arm)
        Option.map(otherwise, visit)
      },
      Opaque: ({ reads }) => {
        for (const segments of Option.getOrElse(reads, () => [])) each(segments, undefined)
      },
      Rows: rows => {
        visit(Node.rowsSource(rows.over))
        Node.rowsBody(rows).forEach(visit)
      },
    })
  }
  visit(node)
}

/**
 * The root `over` gives, once every read of `node` is shown to start there.
 * Over a state, a read built from a Schema must have been built from `over`'s
 * (or a part of it), and one built from raw segments must start at one of its
 * fields. Over an environment, a read must start at one of its slices, and one
 * built from a Schema under `state` (the slice a transition writes) must have
 * been built from that slice's: a lifted part of the state that happens to be
 * named `state` is not the slice. Other slices are only named, since no write
 * reaches them (a lifted step's input is a Schema of its own). A call whose
 * types were bypassed is refused here.
 */
const rootOver = (call: string, node: Node.Node, over: Over): Root => {
  const state = Schema.isSchema(over)
  const slices: Readonly<Record<string, Schema.Top>> = state ? {} : over
  freeReads(node, (segments, anchor) => {
    const fits = state
      ? anchor === undefined
        ? segments.length === 0 || fieldAsts(over.ast, segments[0]!).length > 0
        : isAnchoredAt(over.ast, anchor.at, anchor.ast)
      : (() => {
          const [slice, ...rest] = anchor?.at ?? segments
          const schema =
            slice !== undefined && Object.hasOwn(slices, slice) ? slices[slice] : undefined
          return (
            schema !== undefined &&
            (anchor === undefined ||
              slice !== 'state' ||
              isAnchoredAt(schema.ast, rest, anchor.ast))
          )
        })()
    if (!fits)
      throw new Error(
        `${call}: the expression reads "${segments.join('.')}", which does not start at ${state ? 'the state Schema given' : `a slice of { ${Object.keys(slices).join(', ')} }`}; pass what it was built over (the Schema of Path.from, or the record of Expr.in)`,
      )
  })
  return state ? Root.State : Root.Env
}

/**
 * The dependencies of an expression, as places relative to what it was built
 * over: its state's Schema (`Path.from(State)`, places such as `['n']`) or the
 * record of its slices (`Expr.in({ state: State })`, places such as
 * `['state', 'n']`). The type of `over` must be the expression's environment,
 * and each read must start there, or the call refuses.
 */
export function readsOf<S extends Schema.Top>(
  expr: Expr<NoInfer<S['Type']>, unknown>,
  over: S,
): Reads<'state'>
export function readsOf<Shape extends Readonly<Record<string, Schema.Top>>>(
  expr: Expr<NoInfer<EnvOf<Shape>>, unknown>,
  over: Shape,
): Reads<'env'>
export function readsOf(expr: { readonly node: Node.Node }, over: Over): Reads<Root> {
  const node = nodeOf(expr)
  return readsAt(node, rootOver('Graph.readsOf', node, over))
}

/** The root a path built over `over` is relative to, once checked as `readsOf` checks an expression. */
export const pathRoot = (path: { readonly node: Node.Node }, over: Over): Root =>
  rootOver('Graph.access', path.node, over)
