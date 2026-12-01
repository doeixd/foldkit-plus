/**
 * A term read over the state a transition's writes leave, shared by the
 * Tier 3 checker and the prover. Each says what it does with a read it
 * cannot follow: the checker reads it as a term it cannot see into, the
 * prover refuses the proof.
 */
import { Option } from 'effect'
import * as Node from '../node.js'
import { isNullOp } from '../ops/null.js'
import { recordFields } from '../ops/rec.js'
import * as Path from '../path.js'

/** One write: the path under `state` it targets and the value it writes. */
export interface Write {
  readonly target: ReadonlyArray<string>
  readonly value: Node.Node
}

/** What a reader puts in place of the read of `segments` it cannot follow, `reason` saying why. */
export type Unfollowable = (segments: ReadonlyArray<string>, reason: string) => Node.Node

/** The value `written` puts at the path `rest` under its target, where that can be followed. */
export const project = (
  written: Node.Node,
  rest: ReadonlyArray<string>,
  unfollowable: Unfollowable,
): Node.Node =>
  Node.$match(written, {
    Path: ({ segments, bound }) =>
      Node.Path({
        segments: [...segments, ...rest],
        ast: Option.none(),
        ...(bound === undefined ? {} : { bound }),
      }),
    Lit: ({ value }) =>
      Node.Lit({ value: Option.getOrNull(Path.get(Path.make<unknown, unknown>(rest), value)) }),
    If: ({ cond, then, otherwise }) =>
      Node.If({
        cond,
        then: project(then, rest, unfollowable),
        otherwise: project(otherwise, rest, unfollowable),
      }),
    Match: ({ on, cases, otherwise }) =>
      Node.Match({
        on,
        cases: cases.map(
          ([value, branch]) => [value, project(branch, rest, unfollowable)] as const,
        ),
        otherwise: Option.map(otherwise, branch => project(branch, rest, unfollowable)),
      }),
    // A record replaced whole (`rec.make`): a field it holds is its value, one it lacks is absent.
    Call: call =>
      Option.match(recordFields(call), {
        onNone: () => unfollowable(rest, 'a rule reads a field of a value an operator computes'),
        onSome: fields => {
          const [name, ...under] = rest
          const field = fields.find(([each]) => each === name)
          if (field === undefined) return Node.Lit({ value: null })
          return under.length === 0 ? field[1] : project(field[1], under, unfollowable)
        },
      }),
    Opaque: () => unfollowable(rest, 'a rule reads a field of a value an opaque term computes'),
    Rows: ({ fold: { id: fold } }) =>
      unfollowable(rest, `a rule reads a field of a value rows.${fold} computes`),
  })

/**
 * The read of `segments` after `writes`, where a write touches it. A write
 * strictly beneath `segments` is one it cannot follow, unless `nullOnly`: a
 * write to a child never changes whether its parent is null.
 */
const resolve = (
  segments: ReadonlyArray<string>,
  writes: ReadonlyArray<Write>,
  nullOnly: boolean,
  unfollowable: Unfollowable,
): Option.Option<Node.Node> => {
  if (segments[0] !== 'state') return Option.none()
  const read = segments.slice(1)
  for (const { target, value } of writes) {
    if (Path.isPrefix(target, read)) {
      return Option.some(
        target.length === read.length
          ? value
          : project(value, read.slice(target.length), (_, reason) =>
              unfollowable(segments, reason),
            ),
      )
    }
    if (Path.isPrefix(read, target) && !nullOnly) {
      return Option.some(
        unfollowable(
          segments,
          `a rule reads "${Path.format(read)}" whole and the transition writes "${Path.format(target)}" within it`,
        ),
      )
    }
  }
  return Option.none()
}

/**
 * `node` over the state the writes leave: a read of a written path is its
 * value, a read under one is that part of its value, and a read of a whole
 * a write reaches into is one `unfollowable` decides, except under
 * `null.isNull`. A read bound by a fold is the element's, which no write
 * touches.
 */
export const afterWrites = (
  node: Node.Node,
  writes: ReadonlyArray<Write>,
  unfollowable: Unfollowable,
): Node.Node => {
  const readOf = (path: Node.PathNode, nullOnly: boolean): Node.Node =>
    path.bound !== undefined
      ? path
      : Option.getOrElse(resolve(path.segments, writes, nullOnly, unfollowable), () => path)
  // A node object is rewritten once, so a subterm shared in `node` is shared in the result (#703).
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
      Path: path => readOf(path, false),
      Call: ({ op, args }) => {
        const [only] = args
        if (op === isNullOp && args.length === 1 && only !== undefined && Node.$is('Path')(only)) {
          return Node.Call({ op, args: [readOf(only, true)] })
        }
        return Node.Call({ op, args: args.map(visit) })
      },
      If: ({ cond, then, otherwise }) =>
        Node.If({ cond: visit(cond), then: visit(then), otherwise: visit(otherwise) }),
      Match: ({ on, cases, otherwise }) =>
        Node.Match({
          on: visit(on),
          cases: cases.map(([value, arm]) => [value, visit(arm)] as const),
          otherwise: Option.map(otherwise, visit),
        }),
      Rows: rows => Node.mapRows(rows, visit, visit),
    })
  return visit(node)
}
