/** What a partly known term leaves open, as the laws see it: a `Leftover` summary of each open part. */
import { Option, Schema, type SchemaAST } from 'effect'
import * as Node from '../node.js'
import { admitted, isPortableValue, isSafeNumber } from './admitted.js'
import type { ForeignImplementations } from './eval.js'
import { foreignEntry } from '../readerOptions.js'
import {
  callCannotRefuse,
  callKind,
  isPortableRead,
  isSafeRead,
  kindOfValue,
  readsAlike,
  safeBoundedSum,
  sameKind,
} from './kind.js'
import type { Read } from './reads.js'
import type { ForeignRewritePolicy } from './rewritePolicy.js'
import { maxMagnitude } from '../passes/shapeSchema.js'

export type Reads = Option.Option<ReadonlyArray<ReadonlyArray<string>>>

/** What a part left over reads, an element a fold around it holds among them. */
export type Found = Option.Option<ReadonlyArray<Read>>

/** Open subterm summary read by operator laws; anything else is a concrete value, null, or Refusal. */
export class Leftover {
  constructor(
    readonly kind: Option.Option<Node.ValueKind>,
    readonly cannotRefuse: boolean,
    readonly path: Node.PathNode | undefined,
    readonly unary: { readonly id: string; readonly arg: Leftover } | undefined,
    readonly reads: Found,
    readonly opaque: boolean,
    readonly unsupported: Node.ForeignOp | undefined,
    readonly ast: Option.Option<SchemaAST.AST> = Option.none(),
    readonly node: Node.Node | undefined = undefined,
    readonly lowerBound: number | undefined = undefined,
  ) {}
}

export const isLeftover = (judged: unknown): judged is Leftover => judged instanceof Leftover

export const readsOf = (judged: unknown): Found =>
  isLeftover(judged) ? judged.reads : Option.some([])

/** What the parts left over read, together: none where one reads everything. */
export const readsTogether = (parts: ReadonlyArray<unknown>): Found =>
  Option.map(Option.all(parts.map(readsOf)), reads => reads.flat())

export const opaqueIn = (parts: ReadonlyArray<unknown>): boolean =>
  parts.some(part => isLeftover(part) && part.opaque)

export const unsupportedIn = (parts: ReadonlyArray<unknown>): Node.ForeignOp | undefined =>
  parts.reduce<Node.ForeignOp | undefined>(
    (first, part) => first ?? (isLeftover(part) ? part.unsupported : undefined),
    undefined,
  )

export const kindOfJudged = (judged: unknown): Option.Option<Node.ValueKind> =>
  isLeftover(judged) ? judged.kind : kindOfValue(judged)

/**
 * Two parts are the same term. Decided where a rule's answer turns on it:
 * one read twice, or one call of one argument twice. Two other terms judged
 * the same leave what the rules read as it was, so they are taken as two.
 */
const same = (left: unknown, right: unknown): boolean =>
  isLeftover(left) &&
  isLeftover(right) &&
  (left.path !== undefined && right.path !== undefined
    ? (left.path.set === undefined) === (right.path.set === undefined) &&
      Node.key(left.path) === Node.key(right.path) &&
      readsAlike(left.path, right.path)
    : left.unary !== undefined &&
      right.unary !== undefined &&
      left.unary.id === right.unary.id &&
      same(left.unary.arg, right.unary.arg))

/** A part as the laws see it. */
export const view: Node.View<unknown> = {
  known: judged => (isLeftover(judged) ? Option.none() : Option.some(judged)),
  kind: kindOfJudged,
  cannotRefuse: judged => (isLeftover(judged) ? judged.cannotRefuse : admitted(judged)),
  isRead: judged => isLeftover(judged) && judged.path !== undefined,
  isPortableRead: judged =>
    isLeftover(judged)
      ? judged.path !== undefined && isPortableRead(judged.path)
      : isPortableValue(judged),
  safe: judged =>
    isLeftover(judged)
      ? judged.path !== undefined && isSafeRead(judged.path)
      : isSafeNumber(judged),
  unary: judged => (isLeftover(judged) ? judged.unary : undefined),
  same,
  ast: judged => (isLeftover(judged) ? judged.ast : Option.none()),
  lowerBound: judged =>
    isLeftover(judged) && judged.lowerBound !== undefined
      ? Option.some(judged.lowerBound)
      : Option.none(),
}

const maxAbsOfJudged = (judged: unknown): Option.Option<number> =>
  isLeftover(judged)
    ? Option.flatMap(judged.ast, maxMagnitude)
    : typeof judged === 'number' && Number.isFinite(judged)
      ? Option.some(Math.abs(judged))
      : Option.none()

/** A call left over, with its arguments judged. */
export const openCall = (
  op: Node.AnyOp,
  args: ReadonlyArray<unknown>,
  foreign: ForeignImplementations,
  rewritePolicy?: ForeignRewritePolicy,
  node?: Node.Node,
): Leftover => {
  const [only] = args
  const unrefused =
    (Node.isForeign(op) && rewritePolicy?.callCannotRefuse(view, op, args, foreign) === true) ||
    (!Node.isForeign(op) &&
      args.length === 2 &&
      view.cannotRefuse(args[0]) &&
      view.cannotRefuse(args[1]) &&
      (((op.id === 'eq.in' || op.id === 'eq.among') &&
        !isLeftover(args[1]) &&
        Array.isArray(args[1])) ||
        safeBoundedSum(op, maxAbsOfJudged(args[0]), maxAbsOfJudged(args[1])))) ||
    callCannotRefuse(
      op,
      args.map(arg => [view.cannotRefuse(arg), kindOfJudged(arg)]),
    )
  return new Leftover(
    callKind(op, args.map(kindOfJudged)),
    unrefused,
    undefined,
    args.length === 1 && isLeftover(only)
      ? { id: Node.isForeign(op) ? Node.foreignName(op) : op.id, arg: only }
      : undefined,
    readsTogether(args),
    opaqueIn(args),
    Node.isForeign(op) && foreignEntry(foreign, Node.foreignName(op)) === undefined
      ? op
      : unsupportedIn(args),
    Node.isForeign(op) && op.result !== undefined
      ? Option.some(Schema.NullOr(op.result).ast)
      : Option.none(),
    node,
  )
}

/** A choice left over (`If`, `Match`): its arms' kind, and whether it cannot be refused (`cannotRefuse`). */
export const openChoice = (
  on: Leftover,
  arms: ReadonlyArray<unknown>,
  unrefused: boolean,
  node?: Node.Node,
): Leftover =>
  new Leftover(
    sameKind(arms.map(kindOfJudged)),
    unrefused,
    undefined,
    undefined,
    readsTogether([on, ...arms]),
    opaqueIn([on, ...arms]),
    unsupportedIn([on, ...arms]),
    Option.none(),
    node,
  )

export const toNode = (judged: unknown): Node.Node =>
  isLeftover(judged) ? judged.node! : Node.Lit({ value: judged })
