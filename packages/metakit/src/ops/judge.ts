/**
 * Kleene $K_3$ judgement (`judgeNode`) and settlement (`settleNode`) over a
 * partial environment and optional `facts`, as `residualizeNode` answers,
 * keeping a `Leftover` summary of open parts rather than a residual AST.
 */
import { Data, Option, Schema, SchemaAST } from 'effect'
import * as Node from '../node.js'
import * as Path from '../path.js'
import * as Verdict from '../verdict.js'
import {
  applyCallOp,
  evalNode,
  ifArm,
  matchArm,
  normalizeRead,
  readsArgNodes,
  type ForeignImplementations,
} from './eval.js'
import { nodeListAst } from '../writeHoldsJoin.js'
import {
  createEvidenceTracker,
  decideIfCondWithFacts,
  matchWithFacts,
  narrowBranchFacts,
  normalizeFacts,
  settleCallFacts,
  settlePathWithFacts,
  settleRowsWithFacts,
  trackerSink,
  type FactEvidenceTracker,
} from './factQuery.js'
import type { FactSource, FactSources } from './factSource.js'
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
  partialFoldCannotRefuse,
  readsAlike,
  safeBoundedSum,
  sameKind,
} from './kind.js'
import { nullBesideUnrefused, rewrite } from './laws.js'
import { reading } from '../copyWalk.js'
import { lookupHeld, lookupPartial, lookupRead } from './partial.js'
import { readsOfRows, readsOfTerm, type Read } from './reads.js'
import type { ForeignRewritePolicy } from './rewritePolicy.js'
import { maxMagnitude } from '../passes/shapeSchema.js'

type Reads = Option.Option<ReadonlyArray<ReadonlyArray<string>>>

/** What a part left over reads, an element a fold around it holds among them. */
type Found = Option.Option<ReadonlyArray<Read>>

/** Open subterm summary read by operator laws; anything else is a concrete value, null, or Refusal. */
class Leftover {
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
      Node.key(left.path) === Node.key(right.path) &&
      readsAlike(left.path, right.path)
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
const openCall = (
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
    Node.isForeign(op) && !Object.hasOwn(foreign, Node.foreignName(op)) ? op : unsupportedIn(args),
    Node.isForeign(op) && op.result !== undefined
      ? Option.some(Schema.NullOr(op.result).ast)
      : Option.none(),
    node,
  )
}

/** A choice left over (`If`, `Match`): its arms' kind, and whether it cannot be refused (`cannotRefuse`). */
const openChoice = (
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

const toNode = (judged: unknown): Node.Node =>
  isLeftover(judged) ? judged.node! : Node.Lit({ value: judged })

/** Whether `node` holds an opaque term. */
export const holdsOpaque = (node: Node.Node): boolean =>
  Node.$match(node, {
    Lit: () => false,
    Path: () => false,
    Call: ({ args }) => args.some(holdsOpaque),
    If: ({ cond, then, otherwise }) =>
      holdsOpaque(cond) || holdsOpaque(then) || holdsOpaque(otherwise),
    Match: ({ on, cases, otherwise }) =>
      holdsOpaque(on) ||
      cases.some(([, branch]) => holdsOpaque(branch)) ||
      Option.match(otherwise, { onNone: () => false, onSome: holdsOpaque }),
    Opaque: () => true,
    Rows: rows => [Node.rowsSource(rows.over), ...Node.rowsBody(rows)].some(holdsOpaque),
  })

/** Each foreign operation `node` calls, in the order a walk meets them. */
export const foreignCallsIn = (node: Node.Node): ReadonlyArray<Node.ForeignOp> =>
  Node.$match(node, {
    Lit: () => [],
    Path: () => [],
    Call: ({ op, args }) => [...(Node.isForeign(op) ? [op] : []), ...args.flatMap(foreignCallsIn)],
    If: ({ cond, then, otherwise }) => [cond, then, otherwise].flatMap(foreignCallsIn),
    Match: ({ on, cases, otherwise }) =>
      [on, ...cases.map(([, branch]) => branch), ...Option.toArray(otherwise)].flatMap(
        foreignCallsIn,
      ),
    Opaque: () => [],
    Rows: rows => [Node.rowsSource(rows.over), ...Node.rowsBody(rows)].flatMap(foreignCallsIn),
  })

/**
 * `node` kept whole in what is left, as the laws see a residual node (`residualize.nodeView`):
 * a foreign call is taken as one that may refuse.
 */
const leftoverOfNode = (node: Node.Node, foreign: ForeignImplementations): Leftover => {
  const unaryArg =
    Node.$is('Call')(node) && node.args.length === 1
      ? {
          id: Node.isForeign(node.op) ? Node.foreignName(node.op) : node.op.id,
          arg: leftoverOfNode(node.args[0]!, foreign),
        }
      : undefined
  return new Leftover(
    kindOf(node),
    nodeCannotRefuse(node),
    Node.$is('Path')(node) ? node : undefined,
    unaryArg,
    readsOfTerm(node),
    holdsOpaque(node),
    foreignCallsIn(node).find(op => !Object.hasOwn(foreign, Node.foreignName(op))),
    Node.$is('Path')(node)
      ? node.ast
      : Node.$is('Call')(node) && Node.isForeign(node.op) && node.op.result !== undefined
        ? Option.some(Schema.NullOr(node.op.result).ast)
        : Option.none(),
    node,
  )
}

const nodeCannotRefuse = (node: Node.Node): boolean =>
  !Node.$is('Call')(node)
    ? cannotRefuse(node)
    : !Node.isForeign(node.op) &&
      (cannotRefuse(node) ||
        callCannotRefuse(
          node.op,
          node.args.map(arg => [nodeCannotRefuse(arg), kindOf(arg)] as const),
        ))

/**
 * The parts of a call left partly open, with its list operand kept whole where the op writes
 * through that operand's Schema and what is left of it is not a read (a value, or an open term
 * that may have dropped it), as residualize keeps it (`keepReadOperand`): what is left reads that
 * operand again.
 */
const keptOperand = (
  op: Node.AnyOp,
  args: ReadonlyArray<Node.Node>,
  judged: ReadonlyArray<unknown>,
  foreign: ForeignImplementations,
): ReadonlyArray<unknown> =>
  !Node.isForeign(op) &&
  readsArgNodes(op) &&
  judged.length > 0 &&
  !(isLeftover(judged[0]) && judged[0].path !== undefined) &&
  judged.some(isLeftover) &&
  Option.isSome(nodeListAst(args[0]!))
    ? [leftoverOfNode(args[0]!, foreign), ...judged.slice(1)]
    : judged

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

const settleWithTracker = (
  root: Node.Node,
  partialEnv: unknown,
  foreign: ForeignImplementations,
  rewritePolicy: ForeignRewritePolicy | undefined,
  facts: FactSources | undefined,
  tracker: FactEvidenceTracker,
): Settled => {
  const sink = trackerSink(tracker)
  const initialFacts = normalizeFacts(facts)
  // The caller's environment is read once (`readOnce.ts`); a property no walk reads is not known.
  const walk = reading()

  const visit = (
    node: Node.Node,
    env: unknown,
    activeFacts: ReadonlyArray<FactSource>,
    inBranch = false,
  ): unknown => {
    const settleRewrite = (made: Node.Rewrite<unknown>): unknown => {
      if ('value' in made) return made.value
      if ('call' in made) {
        const callArgs = [made.operand, made.literal]
        if (activeFacts.length > 0) {
          const built = Node.Call({
            op: made.call,
            args: [toNode(made.operand), Node.Lit({ value: made.literal })],
          })
          const settled = settleCallFacts(
            built,
            env === partialEnv ? node : undefined,
            activeFacts,
            sink,
          )
          if (Option.isSome(settled)) return settled.value
          return openCall(made.call, callArgs, foreign, rewritePolicy, built)
        }
        return openCall(made.call, callArgs, foreign, rewritePolicy)
      }
      return made.operand
    }

    return Node.$match(node, {
      Lit: ({ value }) => (value === undefined ? null : normalizeRead(value)),
      Path: path =>
        Option.getOrElse(lookupRead(env, path, walk), () =>
          Option.getOrElse(
            settlePathWithFacts(path, activeFacts, sink),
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
                activeFacts.length > 0 ? path : undefined,
              ),
          ),
        ),
      Call: ({ op, args }) => {
        const judged = keptOperand(
          op,
          args,
          args.map(arg => visit(arg, env, activeFacts, inBranch)),
          foreign,
        )
        if (nullBesideUnrefused(view, op, judged)) return null
        const known = !judged.some(isLeftover)
        const builtNode = (): Node.Call | undefined =>
          activeFacts.length > 0 ? Node.Call({ op, args: judged.map(toNode) }) : undefined
        const openOrFacts = (): unknown => {
          const built = builtNode()
          if (built !== undefined) {
            const settled = settleCallFacts(
              built,
              env === partialEnv ? node : undefined,
              activeFacts,
              sink,
            )
            if (Option.isSome(settled)) return settled.value
          }
          return openCall(op, judged, foreign, rewritePolicy, built)
        }
        if (Node.isForeign(op)) {
          if (!Object.hasOwn(foreign, Node.foreignName(op))) {
            return openCall(op, judged, foreign, rewritePolicy, builtNode())
          }
          if (known) return applyForeign(op, judged, foreign)
          return Option.match(rewritePolicy?.rewrite(view, op, judged, foreign) ?? Option.none(), {
            onNone: openOrFacts,
            onSome: settleRewrite,
          })
        }
        if (known) return applyCallOp(op, judged, args)
        return Option.match(rewrite(view, op, judged), {
          onNone: openOrFacts,
          onSome: settleRewrite,
        })
      },
      If: branch => {
        const cond = visit(branch.cond, env, activeFacts, inBranch)
        if (!isLeftover(cond)) {
          const taken = ifArm(branch, cond === undefined ? null : cond)
          return 'arm' in taken ? visit(taken.arm, env, activeFacts, inBranch) : taken.value
        }
        if (cond.node !== undefined) {
          const decided = decideIfCondWithFacts(
            cond.node,
            branch.cond,
            env === partialEnv,
            activeFacts,
            sink,
          )
          if (Option.isSome(decided)) {
            return visit(decided.value ? branch.then : branch.otherwise, env, activeFacts, inBranch)
          }
        }
        const [thenFacts, elseFacts] = narrowBranchFacts(activeFacts, cond.node)
        const thenVal = visit(branch.then, env, thenFacts, true)
        const elseVal = visit(branch.otherwise, env, elseFacts, true)
        const arms = [thenVal, elseVal]
        return openChoice(
          cond,
          arms,
          cond.cannotRefuse &&
            Option.exists(cond.kind, kind => kind === 'boolean') &&
            arms.every(view.cannotRefuse),
          activeFacts.length > 0
            ? Node.If({ cond: cond.node!, then: toNode(thenVal), otherwise: toNode(elseVal) })
            : undefined,
        )
      },
      Match: match => {
        const on = visit(match.on, env, activeFacts, inBranch)
        if (!isLeftover(on)) {
          const taken = matchArm(match, on === undefined ? null : on)
          return 'arm' in taken ? visit(taken.arm, env, activeFacts, inBranch) : taken.value
        }
        if (activeFacts.length > 0 && on.node !== undefined) {
          const matched = matchWithFacts(on.node, match, activeFacts, sink)
          if (Option.isSome(matched)) {
            return 'arm' in matched.value
              ? visit(matched.value.arm, env, activeFacts, inBranch)
              : matched.value.value
          }
        }
        const cases = match.cases.map(([, arm]) => visit(arm, env, activeFacts, true))
        const otherwise = Option.map(match.otherwise, arm => visit(arm, env, activeFacts, true))
        return openChoice(
          on,
          [...cases, ...Option.toArray(otherwise)],
          on.cannotRefuse &&
            cases.every(view.cannotRefuse) &&
            Option.match(otherwise, {
              onSome: view.cannotRefuse,
              onNone: () => on.path !== undefined && casesCoverRead(match.cases, on.path),
            }),
          activeFacts.length > 0
            ? Node.Match({
                on: on.node!,
                cases: match.cases.map(([label], index) => [label, toNode(cases[index])] as const),
                otherwise: Option.map(otherwise, toNode),
              })
            : undefined,
        )
      },
      Opaque: opaque => {
        if (
          !inBranch &&
          Option.isSome(opaque.reads) &&
          opaque.reads.value.every(segments =>
            Option.isSome(lookupPartial(env, segments, Option.none(), false, walk)),
          )
        ) {
          const value = opaque.run(env, foreign, (body, at) => evalNode(body, at, foreign))
          return value === undefined ? null : normalizeRead(value)
        }
        return new Leftover(
          Option.none(),
          false,
          undefined,
          undefined,
          Option.map(opaque.reads, list => list.map(segments => ({ segments }))),
          true,
          undefined,
          Option.none(),
          activeFacts.length > 0 ? opaque : undefined,
        )
      },
      Rows: rows => {
        const unknown = Node.unknownFold(rows)
        if (Option.isSome(unknown)) return unknown.value
        return rows.fold.judge(
          rows,
          env,
          {
            judge: (inner, at) => visit(inner, at, activeFacts, inBranch),
            known: view.known,
            value: value => value,
            kept: (kept, source, outer, lowerBound) => {
              const body = Node.rowsBody(kept).map(each => visit(each, outer, activeFacts, true))
              let bodyIndex = 0
              const keptNode =
                activeFacts.length > 0
                  ? Node.mapRows(
                      kept,
                      () => toNode(source),
                      () => toNode(body[bodyIndex++]!),
                    )
                  : undefined
              const decided = settleRowsWithFacts(kept.fold.id, keptNode, activeFacts, sink)
              if (Option.isSome(decided)) return decided.value
              return new Leftover(
                kindOf(kept),
                lowerBound !== undefined
                  ? partialFoldCannotRefuse(kept)
                  : foldCannotRefuse(
                      kept,
                      isLeftover(source)
                        ? source.path !== undefined && holdsRead(kept.over, source.path)
                        : holdsValue(kept.over, source),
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
                Option.none(),
                keptNode,
                lowerBound,
              )
            },
          },
          path => lookupHeld(env, path, walk),
          foreign,
        )
      },
    })
  }

  const judged = visit(root, partialEnv, initialFacts)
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

/** Settle `node` against `partialEnv` and optional `facts`. */
export const settleNode = (
  node: Node.Node,
  partialEnv: unknown,
  foreign: ForeignImplementations = {},
  rewritePolicy?: ForeignRewritePolicy,
  facts?: FactSources,
): Settled =>
  settleWithTracker(node, partialEnv, foreign, rewritePolicy, facts, createEvidenceTracker())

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

/** Judge a boolean `Node` against `partialEnv` and optional `facts`. */
export const judgeNode = (
  node: Node.Node,
  partialEnv: unknown,
  foreign: ForeignImplementations = {},
  rewritePolicy?: ForeignRewritePolicy,
  facts?: FactSources,
): Verdict.Verdict<Node.Refusal> => {
  const tracker = createEvidenceTracker()
  return Settled.$match(
    settleWithTracker(node, partialEnv, foreign, rewritePolicy, facts, tracker),
    {
      Known: ({ value }) => {
        if (!tracker.used) return knownVerdict(value)
        if (value === true) return Verdict.True<Node.Refusal>(tracker.evidence)
        const concrete = settleNode(node, partialEnv, foreign, rewritePolicy)
        if (Settled.$is('Known')(concrete)) return knownVerdict(concrete.value)
        const detail = 'facts refute it over an approximation'
        return Verdict.Unknown(detail, Option.some({ kind: 'unreplayed', detail }))
      },
      Open: ({ verdict }) => verdict,
    },
  )
}
