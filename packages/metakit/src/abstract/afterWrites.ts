/**
 * A term read over the state a transition's writes leave, shared by the
 * Tier 3 checker and the prover. Each says what it does with a read it
 * cannot follow: the checker reads it as a term it cannot see into, the
 * prover refuses the proof.
 */
import { Option, type SchemaAST } from 'effect'
import * as Node from '../node.js'
import { joinedReadForms } from '../pathSchema.js'
import { compareCanonical } from '../build.js'
import { atOp } from '../ops/arrAt.js'
import { notOp } from '../ops/bool.js'
import { isNullOp } from '../ops/optOps.js'
import { recordFields } from '../ops/rec.js'
import * as Path from '../path.js'
import { heldRead } from './support.js'
import { membersDroppingChecks } from '../absenceShape.js'

/** One write: the path under `state` it targets and the value it writes. */
export interface Write {
  readonly target: ReadonlyArray<string>
  readonly value: Node.Node
  /** True when the target field is a `Sets.of` whose hold plan deduplicates `value` on write. */
  readonly deduplicates?: boolean
  /** Whether a path under `state` (or another slice) is a `Sets.of` field. */
  readonly isSetPath?: (segments: ReadonlyArray<string>) => boolean
}

/** Whether `ast` holds a declared `Sets.of` member whose writes deduplicate elements. */
export const isSetSchema = (ast: SchemaAST.AST): boolean =>
  membersDroppingChecks(ast).some(member => Option.isSome(Path.setListOf(member)))

/** Whether `node` already produces a deduplicated set (so writing it to `Sets.of` does not drop duplicates). */
export const isDistinctSetExpr = (
  node: Node.Node,
  isSetPath: (segments: ReadonlyArray<string>) => boolean,
): boolean =>
  Node.$match(node, {
    Lit: ({ value }) => {
      if (value === null || value === undefined) return true
      if (!Array.isArray(value)) return false
      if (
        !value.every(
          el => typeof el === 'string' || typeof el === 'number' || typeof el === 'boolean',
        )
      ) {
        return false
      }
      // Each element as the kernel keys it, so two the kernel calls one are not distinct.
      for (let i = 1; i < value.length; i++) {
        const order = compareCanonical(Node.textIdentity(value[i - 1]), Node.textIdentity(value[i]))
        if (order >= 0) return false
      }
      return true
    },
    Path: ({ segments, bound }) => bound === undefined && isSetPath(segments),
    Call: ({ op, args }) => {
      if (Node.isForeign(op)) return false
      if (op.id === 'set.union' || op.id === 'set.intersect' || op.id === 'set.difference') {
        return true
      }
      if (op.id === 'arr.include' || op.id === 'arr.exclude') {
        const [list, elem] = args
        if (list !== undefined && isDistinctSetExpr(list, isSetPath)) return true
        // When `elem` is null, `setOp` returns `list` unchanged without deduplicating.
        return (
          elem !== undefined &&
          Node.$is('Lit')(elem) &&
          elem.value !== null &&
          elem.value !== undefined
        )
      }
      return false
    },
    If: ({ then, otherwise }) =>
      isDistinctSetExpr(then, isSetPath) && isDistinctSetExpr(otherwise, isSetPath),
    Match: ({ cases, otherwise }) =>
      cases.every(([, arm]) => isDistinctSetExpr(arm, isSetPath)) &&
      Option.match(otherwise, {
        onNone: () => true,
        onSome: arm => isDistinctSetExpr(arm, isSetPath),
      }),
    Opaque: () => false,
    Rows: ({ fold: { id }, over }) =>
      id === 'keep' && Node.RowsOver.$is('List')(over) && isDistinctSetExpr(over.list, isSetPath),
  })

/** What a reader puts in place of the read of `segments` it cannot follow, `reason` saying why. */
export type Unfollowable = (segments: ReadonlyArray<string>, reason: string) => Node.Node

/** The list operators whose value is a list, so a position under the written path reads its element. */
const LIST_WRITES: ReadonlySet<string> = new Set(['arr.with', 'arr.append', 'arr.move'])

/** The value `written` puts at the path `rest` under its target, where that can be followed. */
export const project = (
  written: Node.Node,
  rest: ReadonlyArray<string>,
  unfollowable: Unfollowable,
): Node.Node =>
  Node.$match(written, {
    Path: path =>
      Node.Path({
        segments: [...path.segments, ...rest],
        ast: Option.none(),
        ...(path.bound === undefined ? {} : { bound: path.bound }),
        ...joinedReadForms(Node.formsAlong(path), rest, Option.none()),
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
        onNone: () => {
          const [first, ...under] = rest
          // A tuple's position after a list write: the element read at that index, which is what
          // the position's path reads; deeper reads into the element are not followed.
          if (
            first !== undefined &&
            under.length === 0 &&
            Path.isPosition(first) &&
            !Node.isForeign(call.op) &&
            LIST_WRITES.has(call.op.id)
          ) {
            return Node.Call({ op: atOp, args: [written, Node.Lit({ value: Number(first) })] })
          }
          return unfollowable(rest, 'a rule reads a field of a value an operator computes')
        },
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
  for (const { target, value, deduplicates, isSetPath } of writes) {
    if (Path.isPrefix(target, read)) {
      if (deduplicates === true && !nullOnly) {
        return Option.some(
          unfollowable(
            segments,
            `a write to the set "${Path.format(target)}" deduplicates elements, so the post-write value is not substituted raw`,
          ),
        )
      }
      if (target.length === read.length) return Option.some(value)
      const projected = project(value, read.slice(target.length), (_, reason) =>
        unfollowable(segments, reason),
      )
      if (!nullOnly && isSetPath !== undefined) {
        for (let k = target.length + 1; k <= read.length; k++) {
          const prefix = ['state', ...read.slice(0, k)]
          if (!isSetPath(prefix)) continue
          const atPrefix =
            k === read.length
              ? projected
              : project(value, read.slice(target.length, k), (_, reason) =>
                  unfollowable(segments, reason),
                )
          if (!isDistinctSetExpr(atPrefix, isSetPath)) {
            return Option.some(
              unfollowable(
                segments,
                `a write to the set "${Path.format(read.slice(0, k))}" deduplicates elements, so the post-write value is not substituted raw`,
              ),
            )
          }
        }
      }
      return Option.some(projected)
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
 * The value `parentSegs` (under `state`) holds after `priorWrites`. Walks
 * `priorWrites` newest-first so a later write to the parent supersedes an
 * earlier one, and ignores writes strictly under `parentSegs`.
 */
export const parentValueAt = (
  parentSegs: ReadonlyArray<string>,
  priorWrites: ReadonlyArray<Write>,
  unfollowable: Unfollowable,
): Node.Node => {
  for (let i = priorWrites.length - 1; i >= 0; i--) {
    const { target, value } = priorWrites[i]!
    if (!Path.isPrefix(target, parentSegs)) continue
    return target.length === parentSegs.length
      ? value
      : project(value, parentSegs.slice(target.length), (_, reason) =>
          unfollowable(['state', ...parentSegs], reason),
        )
  }
  return heldRead(['state', ...parentSegs])
}

/**
 * Boolean presence condition for a parent value `node` at `MissingParent`,
 * simplifying literals and `rec.make` directly so callers never wrap
 * `rec.make` in `null.isNull`. Returns `Option.none()` when `node` is
 * statically non-null or unfollowable (`Opaque`).
 */
export const parentNotNull = (node: Node.Node): Option.Option<Node.Node> =>
  Node.$match(node, {
    Lit: ({ value }) =>
      value !== null && value !== undefined
        ? Option.none()
        : Option.some(Node.Lit({ value: false })),
    Path: () =>
      Option.some(Node.Call({ op: notOp, args: [Node.Call({ op: isNullOp, args: [node] })] })),
    Call: call =>
      Option.isSome(recordFields(call))
        ? Option.none()
        : Option.some(Node.Call({ op: notOp, args: [Node.Call({ op: isNullOp, args: [call] })] })),
    If: ({ cond, then, otherwise }) =>
      Option.some(
        Node.If({
          cond,
          then: Option.getOrElse(parentNotNull(then), () => Node.Lit({ value: true })),
          otherwise: Option.getOrElse(parentNotNull(otherwise), () => Node.Lit({ value: true })),
        }),
      ),
    Match: ({ on, cases, otherwise }) =>
      Option.some(
        Node.Match({
          on,
          cases: cases.map(
            ([label, arm]) =>
              [
                label,
                Option.getOrElse(parentNotNull(arm), () => Node.Lit({ value: true })),
              ] as const,
          ),
          otherwise: Option.map(otherwise, arm =>
            Option.getOrElse(parentNotNull(arm), () => Node.Lit({ value: true })),
          ),
        }),
      ),
    Opaque: () => Option.none(),
    Rows: () =>
      Option.some(Node.Call({ op: notOp, args: [Node.Call({ op: isNullOp, args: [node] })] })),
  })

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
  // A node object is rewritten once, so a subterm shared in `node` is shared in the result.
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
