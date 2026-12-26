/**
 * Putting a value in place of a read: a rule's read of a field by the value
 * written there, a promise's read of the result by the result. The value
 * stands for what the place holds, so it may take the place of a read that
 * gives that, and of no other: a read that converts, or takes a position in a
 * form its place does not declare, gives another value or a refusal.
 */
import { Option, type SchemaAST } from 'effect'
import { keptLogically, opensOnce, readsLogically } from '../logicalSchema.js'
import * as Node from '../node.js'
import { listElementAsts, type Places } from '../passes/heldAsts.js'
import * as Path from '../path.js'
import { resolvePlace } from '../pathSchema.js'
import { formsAsDeclared } from './fields.js'

/** What a reader puts in place of the read of `segments` it cannot follow, `reason` saying why. */
export type Unfollowable = (segments: ReadonlyArray<string>, reason: string) => Node.Node

/** Operators that ask nothing of what is inside the value they are given. */
export const INSIDE_UNREAD: ReadonlySet<string> = new Set(['null.isNull', 'arr.count'])

/** The Schema `root` declares at `segments`; undefined where it cannot say. */
export const declaredUnder = (
  root: SchemaAST.AST,
  segments: ReadonlyArray<string>,
): SchemaAST.AST | undefined => {
  if (segments.length === 0) return root
  const place = resolvePlace(root, segments)
  return place.kind === 'described' ? place.raw : undefined
}

/**
 * Whether `path` gives the value held at the place it names, whose first
 * `from` segments reach a value of `root`. `insideUnread` says that it is the
 * operand of an operator that asks nothing of its inside (`INSIDE_UNREAD`).
 */
const givesHeld = (
  root: SchemaAST.AST,
  path: Node.PathNode,
  from: number,
  insideUnread: boolean,
): boolean => {
  const end = declaredUnder(root, path.segments.slice(from))
  if (end === undefined || !opensOnce(end)) return false
  if (
    path.forms.terminal === 'logical' &&
    !(insideUnread ? readsLogically(end) : keptLogically(end))
  )
    return false
  return formsAsDeclared(path, segments =>
    segments.length < from
      ? Option.none()
      : Option.match(Option.fromUndefinedOr(declaredUnder(root, segments.slice(from))), {
          onNone: () => undefined,
          onSome: Option.some,
        }),
  )
}

/**
 * What a replaced place is known to hold: the Schema that declares it, or,
 * for a value no Schema declares, whether the one it is shown is of the
 * logical domain (`givesLogical`), which a read with no Schema gives back.
 */
export type Declared = SchemaAST.AST | ((value: Node.Node) => boolean)

/** What the elements of a list are known to be: values of these Schemas, or of the logical domain. */
type Elements = Places | 'logical'

/** Whether `path` reads as one with no Schema does, and so gives back a value of the logical domain. */
const undeclaredRead = ({ forms }: Node.PathNode): boolean =>
  forms.positions.every(form => form === 'storage')

/** How a read is met: as the one operand of `null.isNull`, or anywhere else. */
export type Replace = (path: Node.PathNode, nullOnly: boolean) => Option.Option<Node.Node>

/**
 * `node` with each read under `at`, a place that holds what `declared` says,
 * replaced by what `by` gives for it, where it gives anything. A read `by`
 * replaces that does not give the value held is one `unfollowable` decides,
 * and so is a list `by` replaces where a fold reads its elements in such a
 * way: what stands in its place is not read back as the place declares.
 * A node object is rewritten once, so a subterm shared in `node` is shared in the result.
 */
export const replaceReads = (
  node: Node.Node,
  at: ReadonlyArray<string>,
  declared: Declared,
  unfollowable: Unfollowable,
  by: Replace,
): Node.Node => {
  const under = (path: Node.PathNode): boolean =>
    path.bound === undefined && Path.isPrefix(at, path.segments)
  const gives = (path: Node.PathNode, insideUnread: boolean, value: Node.Node): boolean =>
    typeof declared !== 'function'
      ? givesHeld(declared, path, at.length, insideUnread)
      : undeclaredRead(path) &&
        (path.forms.terminal === 'declared' || insideUnread || declared(value))
  const readOf = (path: Node.PathNode, op: string | undefined): Node.Node => {
    if (!under(path)) return path
    return Option.match(by(path, op === 'null.isNull'), {
      onNone: () => path,
      onSome: value =>
        gives(path, op !== undefined && INSIDE_UNREAD.has(op), value)
          ? value
          : unfollowable(path.segments, 'a rule reads it in a form its Schema does not declare'),
    })
  }
  const memo = new WeakMap<Node.Node, Node.Node>()
  const visit = (current: Node.Node): Node.Node => {
    const known = memo.get(current)
    if (known !== undefined) return known
    const moved = rewrite(current)
    memo.set(current, moved)
    return moved
  }
  const rewrite = (current: Node.Node): Node.Node =>
    Node.$match(current, {
      Lit: lit => lit,
      Opaque: opaque => opaque,
      Path: path => readOf(path, undefined),
      Call: ({ op, args }) => {
        const [only] = args
        return !Node.isForeign(op) &&
          args.length === 1 &&
          only !== undefined &&
          Node.$is('Path')(only)
          ? Node.Call({ op, args: [readOf(only, op.id)] })
          : Node.Call({ op, args: args.map(visit) })
      },
      If: ({ cond, then, otherwise }) =>
        Node.If({ cond: visit(cond), then: visit(then), otherwise: visit(otherwise) }),
      Match: ({ on, cases, otherwise }) =>
        Node.Match({
          on: visit(on),
          cases: cases.map(([value, arm]) => [value, visit(arm)] as const),
          otherwise: Option.map(otherwise, visit),
        }),
      Rows: rows => {
        const elementsOf = (path: Node.PathNode, value: Node.Node): Elements =>
          typeof declared !== 'function'
            ? listElementAsts(declaredPlaces(declared, path, at.length))
            : declared(value)
              ? 'logical'
              : []
        const read = readsIn(Node.rowsSource(rows.over)).find(
          path =>
            under(path) &&
            Option.exists(by(path, false), value => !elementsHeld(rows, elementsOf(path, value))),
        )
        return read === undefined
          ? Node.mapRows(rows, visit, visit)
          : unfollowable(
              read.segments,
              'a fold reads an element of it in a form its Schema does not declare',
            )
      },
    })
  return visit(node)
}

const declaredPlaces = (root: SchemaAST.AST, path: Node.PathNode, from: number): Places => {
  const ast = declaredUnder(root, path.segments.slice(from))
  return ast === undefined ? [] : [ast]
}

/** Every read in `node`, of the environment or of a fold's element. */
const readsIn = (node: Node.Node): ReadonlyArray<Node.PathNode> => {
  const reads: Array<Node.PathNode> = []
  const seen = new Set<Node.Node>()
  const visit = (current: Node.Node): void => {
    if (seen.has(current)) return
    seen.add(current)
    if (Node.$is('Path')(current)) reads.push(current)
    else Node.partsOf(current).forEach(visit)
  }
  visit(node)
  return reads
}

/** Whether each read `rows` makes of its element, one of `elements`, gives the value held there. */
const elementsHeld = (rows: Node.Rows, elements: Elements): boolean => {
  const heldIn = (node: Node.Node, op: string | undefined): boolean => {
    if (Node.$is('Path')(node)) {
      return (
        node.bound !== rows.binder ||
        (elements === 'logical'
          ? undeclaredRead(node)
          : elements.length > 0 &&
            elements.every(ast =>
              givesHeld(ast, node, 0, op !== undefined && INSIDE_UNREAD.has(op)),
            ))
      )
    }
    const id =
      Node.$is('Call')(node) && !Node.isForeign(node.op) && node.args.length === 1
        ? node.op.id
        : undefined
    return (
      Node.partsOf(node).every(part => heldIn(part, id)) &&
      // A fold over a list inside the element reads that list's elements.
      (!Node.$is('Rows')(node) ||
        readsIn(Node.rowsSource(node.over)).every(
          path =>
            path.bound !== rows.binder ||
            elementsHeld(
              node,
              elements === 'logical'
                ? elements
                : listElementAsts(elements.flatMap(ast => declaredPlaces(ast, path, 0))),
            ),
        ))
    )
  }
  return Node.rowsBody(rows).every(part => heldIn(part, undefined))
}
