/**
 * Kleene $K_3$ judgement over a partially known environment (`judgeNode`),
 * and the value it settles a node to (`settleNode`), by evaluating with
 * "not yet known" as one more value.
 *
 * It answers as partial evaluation does (`residualizeNode`): the same rules
 * (`laws.ts`), the same reading of the environment (`partial.ts`), the same
 * `Rows` (`partialRows.ts`). Where partial evaluation would keep part of the
 * expression, this keeps only what its rules read of that part (a `Leftover`):
 * its kind, whether it cannot be refused, whether it is a read or a call of
 * one argument, what it reads, and whether it holds an opaque term or a
 * foreign call no implementation was given for. So a page that judges held
 * rows never builds the expression left over.
 */
import { Data, Option, Schema, SchemaAST } from 'effect'
import * as Node from '../node.js'
import * as Path from '../path.js'
import * as Verdict from '../verdict.js'
import { evalNode, ifArm, matchArm, normalizeRead, type ForeignImplementations } from './eval.js'
import { applyForeign } from './foreignCall.js'
import {
  admitted,
  callCannotRefuse,
  callKind,
  cannotRefuse,
  casesCoverRead,
  foldCannotRefuse,
  holdsRead,
  holdsValue,
  isPortableRead,
  isPortableValue,
  isSafeNumber,
  isSafeRead,
  kindOf,
  kindOfValue,
  maxAbsOfAst,
  safeBoundedSum,
  sameKind,
} from './kind.js'
import { nullBesideUnrefused, rewrite } from './laws.js'
import { lookupPartial, lookupRead } from './partial.js'
import { readsOfRows, type Read } from './reads.js'
import type { ForeignRewritePolicy } from './rewritePolicy.js'

type Reads = Option.Option<ReadonlyArray<ReadonlyArray<string>>>

/** What a part left over reads, an element a fold around it holds among them. */
type Found = Option.Option<ReadonlyArray<Read>>

/**
 * What partial evaluation would leave of a node, as far as a rule reads it.
 * Anything else a judgement meets is a value: null and a `Refusal` among them.
 */
class Leftover {
  constructor(
    readonly kind: Option.Option<Node.ValueKind>,
    readonly cannotRefuse: boolean,
    /** What is left is this read. */
    readonly path: Node.PathNode | undefined,
    /** What is left is a call of this core operation on one argument, itself open. */
    readonly unary: { readonly id: string; readonly arg: Leftover } | undefined,
    /** What is left reads: none where an opaque term reads everything. */
    readonly reads: Found,
    readonly opaque: boolean,
    /** The first foreign call left, depth first, that no implementation was given for. */
    readonly unsupported: Node.ForeignOp | undefined,
    /** Static Schema AST of a path or a custom call's result, where known. */
    readonly ast: Option.Option<SchemaAST.AST> = Option.none(),
  ) {}
}

const isLeftover = (judged: unknown): judged is Leftover => judged instanceof Leftover

const readsOf = (judged: unknown): Found => (isLeftover(judged) ? judged.reads : Option.some([]))

/** What the parts left over read, together: none where one reads everything. */
const readsTogether = (parts: ReadonlyArray<unknown>): Found =>
  Option.map(Option.all(parts.map(readsOf)), reads => reads.flat())

const opaqueIn = (parts: ReadonlyArray<unknown>): boolean =>
  parts.some(part => isLeftover(part) && part.opaque)

const unsupportedIn = (parts: ReadonlyArray<unknown>): Node.ForeignOp | undefined =>
  parts.reduce<Node.ForeignOp | undefined>(
    (first, part) => first ?? (isLeftover(part) ? part.unsupported : undefined),
    undefined,
  )

const kindOfJudged = (judged: unknown): Option.Option<Node.ValueKind> =>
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
      Node.key(left.path) === Node.key(right.path)
    : left.unary !== undefined &&
      right.unary !== undefined &&
      left.unary.id === right.unary.id &&
      same(left.unary.arg, right.unary.arg))

/** A part as the laws see it. */
const view: Node.View<unknown> = {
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
}

const maxAbsOfJudged = (judged: unknown): Option.Option<number> =>
  isLeftover(judged)
    ? Option.flatMap(judged.ast, maxAbsOfAst)
    : typeof judged === 'number' && Number.isFinite(judged)
      ? Option.some(Math.abs(judged))
      : Option.none()

/** A call left over, with its arguments judged. */
const openCall = (
  op: Node.AnyOp,
  args: ReadonlyArray<unknown>,
  foreign: ForeignImplementations,
  rewritePolicy?: ForeignRewritePolicy,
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
    Node.isForeign(op) && !Object.hasOwn(foreign, Node.foreignName(op)) ? op : unsupportedIn(args),
    Node.isForeign(op) && op.result !== undefined
      ? Option.some(Schema.NullOr(op.result).ast)
      : Option.none(),
  )
}

/**
 * A choice left over (`If`, `Match`), with the kind its arms share and
 * whether it cannot be refused, as `cannotRefuse` in `kind.ts` reads the
 * expression partial evaluation leaves.
 */
const openChoice = (on: Leftover, arms: ReadonlyArray<unknown>, unrefused: boolean): Leftover =>
  new Leftover(
    sameKind(arms.map(kindOfJudged)),
    unrefused,
    undefined,
    undefined,
    readsTogether([on, ...arms]),
    opaqueIn([on, ...arms]),
    unsupportedIn([on, ...arms]),
  )

const judge = (
  node: Node.Node,
  env: unknown,
  foreign: ForeignImplementations,
  rewritePolicy?: ForeignRewritePolicy,
  inBranch = false,
): unknown =>
  Node.$match(node, {
    Lit: ({ value }) => (value === undefined ? null : normalizeRead(value)),
    Path: path =>
      Option.getOrElse(
        lookupRead(env, path),
        () =>
          new Leftover(
            kindOf(path),
            cannotRefuse(path),
            path,
            undefined,
            Option.some([path]),
            false,
            undefined,
            path.ast,
          ),
      ),
    Call: ({ op, args }) => {
      const judged = args.map(arg => judge(arg, env, foreign, rewritePolicy, inBranch))
      if (nullBesideUnrefused(view, op, judged)) return null
      const known = !judged.some(isLeftover)
      if (Node.isForeign(op)) {
        const key = Node.foreignName(op)
        if (!Object.hasOwn(foreign, key)) return openCall(op, judged, foreign, rewritePolicy)
        if (known) return applyForeign(op, judged, foreign)
        return Option.match(rewritePolicy?.rewrite(view, op, judged, foreign) ?? Option.none(), {
          onNone: () => openCall(op, judged, foreign, rewritePolicy),
          onSome: made =>
            'value' in made
              ? made.value
              : 'call' in made
                ? openCall(made.call, [made.operand, made.literal], foreign, rewritePolicy)
                : made.operand,
        })
      }
      if (known) return Node.apply(op, judged)
      return Option.match(rewrite(view, op, judged), {
        onNone: () => openCall(op, judged, foreign),
        onSome: made =>
          'value' in made
            ? made.value
            : 'call' in made
              ? openCall(made.call, [made.operand, made.literal], foreign)
              : made.operand,
      })
    },
    If: branch => {
      const cond = judge(branch.cond, env, foreign, rewritePolicy, inBranch)
      if (!isLeftover(cond)) {
        const taken = ifArm(branch, cond === undefined ? null : cond)
        return 'arm' in taken
          ? judge(taken.arm, env, foreign, rewritePolicy, inBranch)
          : taken.value
      }
      const arms = [
        judge(branch.then, env, foreign, rewritePolicy, true),
        judge(branch.otherwise, env, foreign, rewritePolicy, true),
      ]
      return openChoice(
        cond,
        arms,
        cond.cannotRefuse &&
          Option.exists(cond.kind, kind => kind === 'boolean') &&
          arms.every(view.cannotRefuse),
      )
    },
    Match: match => {
      const on = judge(match.on, env, foreign, rewritePolicy, inBranch)
      if (!isLeftover(on)) {
        const taken = matchArm(match, on === undefined ? null : on)
        return 'arm' in taken
          ? judge(taken.arm, env, foreign, rewritePolicy, inBranch)
          : taken.value
      }
      const cases = match.cases.map(([, arm]) => judge(arm, env, foreign, rewritePolicy, true))
      const otherwise = Option.map(match.otherwise, arm =>
        judge(arm, env, foreign, rewritePolicy, true),
      )
      return openChoice(
        on,
        [...cases, ...Option.toArray(otherwise)],
        on.cannotRefuse &&
          cases.every(view.cannotRefuse) &&
          Option.match(otherwise, {
            onSome: view.cannotRefuse,
            onNone: () => on.path !== undefined && casesCoverRead(match.cases, on.path),
          }),
      )
    },
    Opaque: opaque => {
      if (
        !inBranch &&
        Option.isSome(opaque.reads) &&
        opaque.reads.value.every(segments =>
          Option.isSome(lookupPartial(env, segments, Option.none())),
        )
      ) {
        const value = opaque.run(env, foreign, (body, at) => evalNode(body, at, foreign))
        return value === undefined ? null : value
      }
      return new Leftover(
        Option.none(),
        false,
        undefined,
        undefined,
        Option.map(opaque.reads, list => list.map(segments => ({ segments }))),
        true,
        undefined,
      )
    },
    Rows: rows =>
      rows.fold.judge(
        rows,
        env,
        {
          judge: (inner, at) => judge(inner, at, foreign, rewritePolicy, inBranch),
          known: view.known,
          value: value => value,
          kept: (kept, source, outer) => {
            const body = Node.rowsBody(kept).map(each =>
              judge(each, outer, foreign, rewritePolicy, true),
            )
            return new Leftover(
              kindOf(kept),
              foldCannotRefuse(
                kept,
                isLeftover(source)
                  ? source.path !== undefined && holdsRead(kept.over, source.path)
                  : holdsValue(kept.over, source),
                // The test is the body's first part, where there is one.
                Option.isNone(kept.where) || view.cannotRefuse(body[0]),
              ),
              undefined,
              undefined,
              Option.map(Option.all([readsOf(source), readsTogether(body)]), ([from, read]) =>
                readsOfRows(kept, from, read),
              ),
              opaqueIn([source, ...body]),
              kept.op !== undefined && !Object.hasOwn(foreign, Node.foreignName(kept.op))
                ? kept.op
                : unsupportedIn([source, ...body]),
            )
          },
        },
        segments => lookupPartial(env, segments, Option.none(), true),
        foreign,
      ),
  })

/**
 * What a partly known environment settles a node to: its value (null or a
 * `Node.Refusal` among them), or, where it rests on what the environment
 * lacks, why it is open and what the rest of it reads.
 */
export type Settled = Data.TaggedEnum<{
  Known: { readonly value: unknown }
  Open: {
    /** Each path what is left reads, once; none where an opaque term reads everything. */
    readonly reads: Reads
    /** Why it is open: an `Unknown` verdict, as `judgeNode` gives it. */
    readonly verdict: Verdict.Verdict<never>
  }
}>

export const Settled = Data.taggedEnum<Settled>()

/** Each read of the environment once; a read of an element no fold around holds is a malformed term. */
const once = (reads: Found): Reads =>
  Option.map(reads, found => {
    const paths = found.map(({ segments, bound }) => {
      if (bound !== undefined) throw Node.escaped()
      return segments
    })
    return [...new Map(paths.map(segments => [JSON.stringify(segments), segments])).values()]
  })

/**
 * Settle `node` against `partialEnv`. A foreign call over known arguments
 * runs the implementation `foreign` gives, and is open where it gives none.
 */
export const settleNode = (
  node: Node.Node,
  partialEnv: unknown,
  foreign: ForeignImplementations = {},
  rewritePolicy?: ForeignRewritePolicy,
): Settled => {
  const judged = judge(node, partialEnv, foreign, rewritePolicy)
  if (!isLeftover(judged)) return Settled.Known({ value: judged })
  const reads = once(judged.reads)
  const unsupported = judged.unsupported
  const verdict = judged.opaque
    ? Verdict.Unknown<never>(
        'residual contains opaque term',
        Option.some({ kind: 'opaque', detail: 'residual contains an opaque function' }),
      )
    : unsupported !== undefined
      ? Verdict.Unknown<never>(
          `no implementation of ${Node.foreignName(unsupported)}`,
          Option.some({ kind: 'unsupported', detail: Node.foreignName(unsupported) }),
        )
      : missing(reads)
  return Settled.Open({ reads, verdict })
}

const missing = (reads: Reads): Verdict.Verdict<never> => {
  const detail = Option.match(reads, {
    onNone: () => 'unknown environment reads',
    onSome: paths => paths.map(Path.format).join(', '),
  })
  return Verdict.Unknown(
    `missing environment: ${detail}`,
    Option.some({ kind: 'missing-env', detail }),
  )
}

/** What a guard that evaluates to `value` is judged: held, false, or refused as evaluation refuses it. */
export const knownVerdict = (value: unknown): Verdict.Verdict<Node.Refusal> => {
  if (value === true) return Verdict.True(Option.some(Verdict.Proved('concrete')))
  // Evaluation refuses a guard that is neither a boolean, null nor undefined.
  if (typeof value === 'boolean' || value === null || value === undefined)
    return Verdict.False<Node.Refusal>(Option.none())
  return Verdict.False<Node.Refusal>(
    Option.some(
      Node.isRefusal(value) ? value : Node.illTyped('transition guard', 'a boolean', value),
    ),
  )
}

/**
 * Judge a boolean `Node` against `partialEnv`: `True` where it is known to
 * hold, `False` where it is known not to (false, null, or refused, and then
 * the refusal is its `witness`), `Unknown` where the environment or the
 * evaluator leaves it open.
 */
export const judgeNode = (
  node: Node.Node,
  partialEnv: unknown,
  foreign: ForeignImplementations = {},
  rewritePolicy?: ForeignRewritePolicy,
): Verdict.Verdict<Node.Refusal> =>
  Settled.$match(settleNode(node, partialEnv, foreign, rewritePolicy), {
    Known: ({ value }) => knownVerdict(value),
    Open: ({ verdict }) => verdict,
  })
