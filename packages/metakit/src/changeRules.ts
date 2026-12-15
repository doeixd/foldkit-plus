/**
 * The rules a change plan is decided by that read one term at a time: the
 * safe range shown by the facts, the parts of a term, a reordering, the fold
 * `Kept.fromExpr` keeps and a threshold the step moves toward one answer.
 */
import { Option } from 'effect'
import { integral } from './passes/shapeExact.js'
import type { Written } from './changeRows.js'
import { KeepCondition, Plan, Reason } from './changeShape.js'
import type { Reads } from './footprint.js'
import { declaredKeyOfList } from './footprintWalk.js'
import * as Node from './node.js'
import { isOp } from './ops/eq.js'
import type { FactSource, Receipt } from './ops/factSource.js'
import { gteOp, lteOp } from './ops/ord.js'
import type { Direction } from './properties.js'
import * as Verdict from './verdict.js'

export const MAX = Number.MAX_SAFE_INTEGER

export const emptyReceipt: Receipt = { assumptions: [], applied: [], leftAlone: [] }

export const merge = (receipts: ReadonlyArray<Receipt>): Receipt => ({
  assumptions: Array.from(new Set(receipts.flatMap(r => r.assumptions))),
  applied: receipts.flatMap(r => r.applied),
  leftAlone: [],
})

export const call = (op: Node.AnyOp, ...args: ReadonlyArray<Node.Node>): Node.Node =>
  Node.Call({ op, args })

export const lit = (value: unknown): Node.Node => Node.Lit({ value })

export const text = (segments: ReadonlyArray<string>): string => JSON.stringify(segments)

export const startsWith = (place: ReadonlyArray<string>, prefix: ReadonlyArray<string>): boolean =>
  prefix.length <= place.length && prefix.every((segment, at) => place[at] === segment)

/** A receipt naming what the first source to show `condition` true assumed, or none. */
export const proves = (
  facts: ReadonlyArray<FactSource<never>>,
  condition: Node.Node,
): Option.Option<Receipt> =>
  Option.map(
    Option.fromUndefinedOr(facts.find(source => Verdict.isTrue(source.decide(condition)))),
    source => ({ assumptions: source.assumptions, applied: [], leftAlone: [] }),
  )

/** A receipt where every part is shown within the safe range (so never null or refused), else none. */
export const ranged = (
  facts: ReadonlyArray<FactSource<never>>,
  parts: ReadonlyArray<Node.Node>,
): Option.Option<Receipt> =>
  Option.map(
    Option.all(
      parts.flatMap(part => [
        proves(facts, call(gteOp, part, lit(-MAX))),
        proves(facts, call(lteOp, part, lit(MAX))),
      ]),
    ),
    merge,
  )

/** Every read and every operation of a term, each once. */
export const subterms = (node: Node.Node): ReadonlyArray<Node.Node> => {
  const out = new Set<Node.Node>()
  const visit = (current: Node.Node): void => {
    if (out.has(current)) return
    if (Node.$is('Path')(current) || Node.$is('Call')(current)) out.add(current)
    if (Node.$is('Call')(current)) current.args.forEach(visit)
  }
  visit(node)
  return Array.from(out)
}

/** The terms an admitted guard holds true: its `and`s taken apart. */
export const conjunctsOf = (guard: Node.Node): ReadonlyArray<Node.Node> =>
  Node.$is('Call')(guard) && !Node.isForeign(guard.op) && guard.op.id === 'bool.and'
    ? guard.args.flatMap(conjunctsOf)
    : [guard]

/**
 * The parts of a term whose outcome decides its own: none for a leaf, a fold
 * (its body reads an element) or a custom operation, whose code is not seen
 * and so is not taken to give one answer for one input.
 */
export const childrenOf = (node: Node.Node): ReadonlyArray<Node.Node> =>
  Node.$match(node, {
    Call: ({ op, args }) => (Node.isForeign(op) ? [] : args),
    If: ({ cond, then, otherwise }) => [cond, then, otherwise],
    Match: ({ on, cases, otherwise }) => [
      on,
      ...cases.map(([, arm]) => arm),
      ...Option.toArray(otherwise),
    ],
    Lit: () => [],
    Path: () => [],
    Opaque: () => [],
    Rows: () => [],
  })

/** The keys of every part of `node` (itself included) whose proof another value could reuse. */
export const partKeys = (node: Node.Node): ReadonlySet<string> => {
  const out = new Set<string>()
  const visit = (current: Node.Node): void => {
    const key = Node.key(current)
    if (out.has(key)) return
    out.add(key)
    childrenOf(current).forEach(visit)
  }
  visit(node)
  return out
}

export const isMembership = (place: Reads<'state'>['must'][number], length: number): boolean => {
  const last = place[length]
  return (
    place.length === length + 1 &&
    last !== undefined &&
    typeof last !== 'string' &&
    last._tag === 'Membership'
  )
}

/** A list written as a reordering of itself (`Transition.move`). */
export const reorders = (write: Written): boolean => {
  const { node } = write.value
  if (!Node.$is('Call')(node) || Node.isForeign(node.op) || node.op.id !== 'arr.move') return false
  const list = node.args[0]
  return (
    list !== undefined &&
    Node.$is('Path')(list) &&
    list.bound === undefined &&
    text(list.segments) === text(['state', ...write.target])
  )
}

/**
 * Whether `write` changes the list at `list` row by row, and nothing beside
 * it: a write of a row's field, or a list built from its own rows (a patch, a
 * removal, an insertion, an append or a move of them). A list replaced from
 * elsewhere (another list, a literal) is not: a keeper would diff every row,
 * which costs what evaluating does.
 */
const rowWiseFolds = new Set<string>(['keep', 'patch'])
const rowWiseOps = new Set<string>(['arr.append', 'arr.move', 'arr.with'])

export const rowWise = (write: Written, list: ReadonlyArray<string>): boolean => {
  if (!startsWith(write.target, list)) return false
  if (write.target.length > list.length) return true
  const own = text(['state', ...list])
  const fromOwn = (node: Node.Node): boolean =>
    Node.$match(node, {
      Path: path => path.bound === undefined && text(path.segments) === own,
      Rows: rows =>
        rowWiseFolds.has(rows.fold.id) &&
        Node.RowsOver.$is('List')(rows.over) &&
        fromOwn(rows.over.list),
      Call: ({ op, args }) =>
        !Node.isForeign(op) && rowWiseOps.has(op.id) && args[0] !== undefined && fromOwn(args[0]),
      If: ({ then, otherwise }) => fromOwn(then) && fromOwn(otherwise),
      Lit: () => false,
      Match: () => false,
      Opaque: () => false,
    })
  return fromOwn(write.value.node)
}

/**
 * The fold `Kept.fromExpr` keeps: the keyed list it reads through any `keep`s,
 * and the terms its keeper asks of one row at a time (the fold's test and
 * value, and each `keep`'s test).
 */
export interface KeptSource {
  readonly list: ReadonlyArray<string>
  readonly rowTerms: ReadonlyArray<Node.Node>
}

/** The fold a value is, over a keyed list path through any `keep`s: what `Kept.fromExpr` keeps. */
export const keptSource = (node: Node.Node): Option.Option<KeptSource> => {
  const unwind = (
    list: Node.Node,
    rowTerms: ReadonlyArray<Node.Node>,
  ): Option.Option<KeptSource> => {
    if (Node.$is('Rows')(list) && list.fold.id === 'keep' && Node.RowsOver.$is('List')(list.over))
      return unwind(list.over.list, [...rowTerms, ...Option.toArray(list.where)])
    return Node.$is('Path')(list) &&
      list.bound === undefined &&
      declaredKeyOfList(list) !== undefined
      ? Option.some({ list: list.segments, rowTerms })
      : Option.none()
  }
  if (Node.$is('Call')(node) && !Node.isForeign(node.op) && node.op.id === 'arr.count')
    return node.args.length === 1 ? unwind(node.args[0]!, []) : Option.none()
  if (!Node.$is('Rows')(node) || !Node.RowsOver.$is('List')(node.over)) return Option.none()
  const own = [...Option.toArray(node.where), ...Option.toArray(node.value)]
  switch (node.fold.id) {
    case 'sum':
      // Only an integer total is the exact total, whatever the order of its rows.
      return Option.exists(node.value, integral) ? unwind(node.over.list, own) : Option.none()
    case 'count':
    case 'min':
    case 'max':
    case 'any':
    case 'every':
      return unwind(node.over.list, own)
    default:
      return Option.none()
  }
}

/**
 * A comparison of a written state path with what the step does not write,
 * under a write that moves the path one way by an amount whose sign the
 * facts decide: the answer it moves toward stays.
 */
export const threshold = (
  node: Node.Node,
  write: Written,
  facts: ReadonlyArray<FactSource<never>>,
  unwritten: (side: Node.Node) => boolean,
): Option.Option<Plan<unknown>> => {
  if (!Node.$is('Call')(node) || node.args.length !== 2) return Option.none()
  const comparison = node.op
  if (Node.isForeign(comparison)) return Option.none()
  const order = comparison.properties.monotone
  if (order === undefined || comparison.returns !== 'boolean') return Option.none()
  const at = node.args.findIndex(
    side =>
      Node.$is('Path')(side) &&
      side.bound === undefined &&
      text(side.segments) === text(write.target),
  )
  if (at < 0 || !unwritten(node.args[1 - at]!)) return Option.none()
  const value = write.value.node
  if (!Node.$is('Call')(value) || value.args.length !== 2) return Option.none()
  const arithmetic = value.op
  if (Node.isForeign(arithmetic)) return Option.none()
  const self = (arg: Node.Node | undefined) =>
    arg !== undefined &&
    Node.$is('Path')(arg) &&
    arg.bound === undefined &&
    text(arg.segments) === text(['state', ...write.target])
  // The amount sits where the operation's identity does, so `x op 0` is `x`.
  const identity = arithmetic.properties.identity
  const amountAt = self(value.args[0]) ? 1 : self(value.args[1]) ? 0 : -1
  const fits =
    identity !== undefined &&
    identity.value === 0 &&
    (identity.side === 'both' || (identity.side === 'right') === (amountAt === 1))
  const towards = arithmetic.properties.monotone?.[amountAt]
  if (amountAt < 0 || !fits || towards === undefined) return Option.none()
  const amount = value.args[amountAt]!
  const flip = (direction: Direction): Direction => (direction === 'up' ? 'down' : 'up')
  const signed = Option.orElse(
    Option.map(proves(facts, call(gteOp, amount, lit(0))), receipt => ({
      moves: towards,
      receipt,
    })),
    () =>
      Option.map(proves(facts, call(lteOp, amount, lit(0))), receipt => ({
        moves: flip(towards),
        receipt,
      })),
  )
  return Option.map(signed, ({ moves, receipt }) => {
    const stable = moves === order[at]
    return Plan.KeepWhile<unknown>({
      when: call(isOp, Node.Path({ segments: ['held'], ast: Option.none() }), lit(stable)),
      otherwise: Plan.Evaluate({
        reason: Reason.Reaches({
          detail: 'the threshold did not hold its stable answer before the step',
        }),
      }),
      evidence: KeepCondition.Monotone({
        read: write.target,
        moves,
        comparison: comparison.id,
        stable,
      }),
      receipt,
    })
  })
}
