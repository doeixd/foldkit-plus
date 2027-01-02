/**
 * The cases of a `choose` arm, so each is mutated and named on its own. A
 * `choose` lowers to one guard and one write per target that read every
 * alternative's condition (`machinePhases.ts`), so mutating that combined
 * guard cannot say which case a survivor belongs to. The condition of
 * alternative `i` sits in them as `isTrue(condition)` (as `condition` where it
 * is the only alternative); a case is replaced there by that shape.
 */
import { Option } from 'effect'
import { nodeOf } from './term.js'
import * as Node from './node.js'
import { phaseEdgesOf } from './machinePhaseGraph.js'
import { Taken } from './machinePhaseTypes.js'
import { isTrue } from './machinePhases.js'

/** One alternative of a `choose` arm that has a condition. */
interface ChooseCase {
  readonly index: number
  /** The phase the alternative enters. */
  readonly to: string
  readonly condition: Node.Node
  /** The term as it sits in the arm's guard and writes, given `condition`. */
  readonly site: (condition: Node.Node) => Node.Node
}

/** The conditioned alternatives of `arm`: none for an arm that is not a `choose` or has no condition. */
export const casesOf = (arm: unknown): ReadonlyArray<ChooseCase> =>
  Option.match(phaseEdgesOf(arm), {
    onNone: () => [],
    onSome: ({ edges }) =>
      edges.flatMap((edge, index) =>
        Taken.$match(edge.taken, {
          To: () => [],
          Otherwise: () => [],
          When: ({ condition }) => [
            {
              index,
              to: edge.to.name,
              condition: nodeOf(condition),
              site: (node: Node.Node) => (edges.length === 1 ? node : isTrue(node)),
            },
          ],
        }),
      ),
  })

/** `node` with each subterm `replace` answers for replaced, and the rest rebuilt unchanged. */
const rewrite = (
  node: Node.Node,
  replace: (node: Node.Node) => Option.Option<Node.Node>,
): Node.Node => {
  const hit = replace(node)
  if (Option.isSome(hit)) return hit.value
  const again = (child: Node.Node): Node.Node => rewrite(child, replace)
  return Node.$match(node, {
    Lit: lit => lit,
    Path: path => path,
    Opaque: opaque => opaque,
    Call: ({ op, args }) => Node.Call({ op, args: args.map(again) }),
    If: ({ cond, then, otherwise }) =>
      Node.If({ cond: again(cond), then: again(then), otherwise: again(otherwise) }),
    Match: ({ on, cases, otherwise }) =>
      Node.Match({
        on: again(on),
        cases: cases.map(([tag, body]) => [tag, again(body)] as const),
        otherwise: Option.map(otherwise, again),
      }),
    Rows: rows => Node.mapRows(rows, again, again),
  })
}

/** `node` with the term `from` read as, where it sits, read as `to`. */
export const replaceTerm = (node: Node.Node, from: Node.Node, to: Node.Node): Node.Node => {
  return rewrite(node, at =>
    at._tag === from._tag && Node.sameTerm(at, from) ? Option.some(to) : Option.none(),
  )
}

/** `node` with each case's term hidden behind an opaque placeholder, so a mutation cannot reach into it. */
export const maskCases = (
  node: Node.Node,
  cases: ReadonlyArray<ChooseCase>,
): { readonly masked: Node.Node; readonly restore: (masked: Node.Node) => Node.Node } => {
  const placeholders = new Map<Node.Node, Node.Node>()
  let masked = node
  for (const found of cases) {
    const term = found.site(found.condition)
    const placeholder = Node.Opaque({
      name: `case ${found.index}`,
      gives: Node.termResult,
      reads: Option.none(),
      run: () => null,
    })
    placeholders.set(placeholder, term)
    masked = replaceTerm(masked, term, placeholder)
  }
  return {
    masked,
    restore: at => rewrite(at, here => Option.fromUndefinedOr(placeholders.get(here))),
  }
}
