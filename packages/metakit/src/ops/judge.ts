/**
 * Kleene $K_3$ judgement (`judgeNode`) and settlement (`settleNode`) over a
 * partial environment and optional `facts`, as `residualizeNode` answers,
 * keeping a `Leftover` summary of open parts rather than a residual AST.
 */
import { ifArm } from '../ifArm.js'
import { Data, Option, Schema } from 'effect'
import * as Node from '../node.js'
import type { Authentic } from '../made.js'
import { askNode } from '../nodeTree.js'
import { askParts } from '../optionReads.js'
import * as Path from '../path.js'
import * as Verdict from '../verdict.js'
import {
  runOpaque,
  normalizeRead,
  readsRows,
  isRefusedRead,
  takesReading,
  type ForeignImplementations,
} from './eval.js'
import { readOperands } from './operands.js'
import { matchArm } from './matchArm.js'
import { foreignCallsIn, holdsOpaque } from '../nodeReads.js'
import { unheld } from '../unheld.js'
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
import {
  callCannotRefuse,
  cannotRefuse,
  casesCoverRead,
  foldCannotRefuse,
  holdsRead,
  holdsValue,
  kindOf,
  partialFoldCannotRefuse,
} from './kind.js'
import { nullBesideUnrefused, rewrite } from './laws.js'
import { type Copying, reading } from '../copyWalk.js'
import { applyForeign, frameOf, EMPTY_FOREIGN, foreignEntry } from '../implementationTable.js'
import {
  addsFoldRead,
  addsRowRead,
  answeredBeside,
  applyKnown,
  heldArgument,
  noteRows,
  lookupSource,
  lookupPartial,
  lookupRead,
  losesRowRead,
  refusedForRow,
} from './partial.js'
import { asksHeld } from './foreignArgument.js'
import { readingOf, readingOfOpaque, readingOfPath, readingOfRows } from './reads.js'
import type { ForeignRewritePolicy } from './rewritePolicy.js'
import { argsWait, holdsRow } from './waits.js'
import {
  Leftover,
  isLeftover,
  openCall,
  openChoice,
  opaqueIn,
  readsOf,
  toNode,
  unsupportedIn,
  view,
  type Found,
  type Reads,
} from './leftover.js'

/**
 * `node` kept whole in what is left, as the laws see a residual node (`nodeView`):
 * a foreign call is taken as one that may refuse.
 */
const leftoverOfNode = (node: Node.Node, foreign: Authentic<ForeignImplementations>): Leftover => {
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
    readingOf(node),
    holdsOpaque(node),
    foreignCallsIn(node).find(op => foreignEntry(foreign, Node.foreignName(op)) === undefined),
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

export const Settled = /* @__PURE__ */ Data.taggedEnum<Settled>()

/** Each read of the environment once; a read of an element no fold around holds is a malformed term. */
const once = (reads: Found): Reads =>
  Option.map(reads, ({ all }) => {
    const paths = all.map(({ segments, bound }) => {
      if (bound !== undefined) throw Node.escaped()
      return segments
    })
    return [...new Map(paths.map(segments => [JSON.stringify(segments), segments])).values()]
  })

const settleWithTracker = (
  given: Node.Node,
  partialEnv: unknown,
  givenForeign: ForeignImplementations,
  givenPolicy: ForeignRewritePolicy | undefined,
  facts: FactSources | undefined,
  tracker: FactEvidenceTracker,
  walk: Copying,
): Settled => {
  const root = askNode(given)
  if (Node.isRefusal(root)) return Settled.Known({ value: root })
  const parts = askParts(givenForeign, givenPolicy)
  if (!parts.ok) return Settled.Known({ value: parts.refusal })
  const { foreign, rewritePolicy } = parts
  const sink = trackerSink(tracker)
  const initialFacts = normalizeFacts(facts)

  const visit = (
    node: Node.Node,
    env: unknown,
    activeFacts: ReadonlyArray<FactSource>,
    inBranch = false,
    waits = false,
  ): unknown => {
    const answer = visitOnce(node, env, activeFacts, inBranch, waits)
    return isLeftover(answer) ? answer : unheld(answer, walk)
  }

  const visitOnce = (
    node: Node.Node,
    env: unknown,
    activeFacts: ReadonlyArray<FactSource>,
    inBranch: boolean,
    waits: boolean,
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
      Path: path => {
        const open = () =>
          new Leftover(
            kindOf(path),
            cannotRefuse(path),
            path,
            undefined,
            Option.some(readingOfPath(path)),
            false,
            undefined,
            path.ast,
            activeFacts.length > 0 ? path : undefined,
          )
        return Option.match(lookupRead(env, path, walk), {
          onSome: value => (waits && holdsRow(value) ? open() : value),
          onNone: () => Option.getOrElse(settlePathWithFacts(path, activeFacts, sink), open),
        })
      },
      Call: ({ op, args }) => {
        const ofArgs = argsWait(op, waits)
        const parts = readOperands(op, walk, () =>
          args.map((arg, index) => {
            const isInstance = asksHeld(op, index)
            const part = visit(arg, env, activeFacts, inBranch, ofArgs || isInstance)
            return isInstance && Node.isForeign(op) && isLeftover(part)
              ? Option.getOrElse(heldArgument(op, index, arg, env, foreign, walk), () => part)
              : part
          }),
        )
        const list = readsRows(op, args)
        const isOpen = parts.some(isLeftover)
        const [first] = parts
        const isKeptGiven =
          (list !== undefined && refusedForRow(env, list, parts[0], walk)) ||
          (list === undefined
            ? isLeftover(first) && first.path !== undefined && addsRowRead(op, first.path)
            : isOpen && losesRowRead(first))
        const judged =
          isKeptGiven || isOpen
            ? parts.map((part, index) =>
                (isKeptGiven && index === 0) ||
                (isOpen && isRefusedRead(part) && takesReading(op, index))
                  ? leftoverOfNode(args[index]!, foreign)
                  : part,
              )
            : parts
        const beside =
          waits || isKeptGiven ? Option.none() : answeredBeside(op, args, parts, env, foreign, walk)
        if (Option.isSome(beside)) return beside.value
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
          if (foreignEntry(foreign, Node.foreignName(op)) === undefined) {
            return openCall(op, judged, foreign, rewritePolicy, builtNode())
          }
          if (known) return applyForeign(op, judged, foreign, frameOf(foreign, walk))
          return Option.match(rewritePolicy?.rewrite(view, op, judged, foreign) ?? Option.none(), {
            onNone: openOrFacts,
            onSome: settleRewrite,
          })
        }
        if (known) return applyKnown(op, judged, args, env, walk)
        return Option.match(rewrite(view, op, judged), {
          onNone: openOrFacts,
          onSome: settleRewrite,
        })
      },
      If: branch => {
        const cond = visit(branch.cond, env, activeFacts, inBranch)
        if (!isLeftover(cond)) {
          const taken = ifArm(branch, cond === undefined ? null : cond)
          return 'arm' in taken ? visit(taken.arm, env, activeFacts, inBranch, waits) : taken.value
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
            const arm = decided.value ? branch.then : branch.otherwise
            return visit(arm, env, activeFacts, inBranch, waits)
          }
        }
        const [thenFacts, elseFacts] = narrowBranchFacts(activeFacts, cond.node)
        const thenVal = visit(branch.then, env, thenFacts, true, waits)
        const elseVal = visit(branch.otherwise, env, elseFacts, true, waits)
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
          return 'arm' in taken ? visit(taken.arm, env, activeFacts, inBranch, waits) : taken.value
        }
        if (activeFacts.length > 0 && on.node !== undefined) {
          const matched = matchWithFacts(on.node, match, activeFacts, sink)
          if (Option.isSome(matched)) {
            return 'arm' in matched.value
              ? visit(matched.value.arm, env, activeFacts, inBranch, waits)
              : matched.value.value
          }
        }
        const cases = match.cases.map(([, arm]) => visit(arm, env, activeFacts, true, waits))
        const otherwise = Option.map(match.otherwise, arm =>
          visit(arm, env, activeFacts, true, waits),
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
          opaque.gives.kind === 'term' &&
          Option.isSome(opaque.reads) &&
          opaque.reads.value.every(segments =>
            Option.exists(
              lookupPartial(env, segments, Option.none(), false, walk),
              value => !Node.isRefusal(value),
            ),
          )
        ) {
          const value = runOpaque(opaque, env, foreign, walk)
          if (!waits || !holdsRow(value)) return value
        }
        return new Leftover(
          Option.none(),
          false,
          undefined,
          undefined,
          readingOfOpaque(opaque),
          true,
          undefined,
          Option.none(),
          activeFacts.length > 0 ? opaque : undefined,
        )
      },
      Rows: rows => {
        noteRows(rows, env, foreign, walk)
        return rows.fold.judge(
          rows,
          env,
          {
            waits,
            judge: (inner, at, ofInner) => visit(inner, at, activeFacts, inBranch, ofInner),
            known: view.known,
            value: value => value,
            kept: (kept, given, outer, lowerBound) => {
              const source =
                isLeftover(given) && given.path !== undefined && addsFoldRead(kept, given.path)
                  ? leftoverOfNode(Node.rowsSource(kept.over), foreign)
                  : given
              const body = Node.rowsBody(kept).map(each =>
                visit(each, outer, activeFacts, true, waits),
              )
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
                Option.map(
                  Option.all([readsOf(source), Option.all(body.map(readsOf))]),
                  ([from, read]) => readingOfRows(kept, from, read),
                ),
                opaqueIn([source, ...body]),
                kept.op !== undefined &&
                  foreignEntry(foreign, Node.foreignName(kept.op)) === undefined
                  ? kept.op
                  : unsupportedIn([source, ...body]),
                Option.none(),
                keptNode,
                lowerBound,
              )
            },
          },
          lookupSource(env, foreign, walk),
          foreign,
          frameOf(foreign, walk),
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
  foreign: ForeignImplementations = EMPTY_FOREIGN,
  rewritePolicy?: ForeignRewritePolicy,
  facts?: FactSources,
  walk: Copying = reading(true),
): Settled =>
  settleWithTracker(node, partialEnv, foreign, rewritePolicy, facts, createEvidenceTracker(), walk)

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
  foreign: ForeignImplementations = EMPTY_FOREIGN,
  rewritePolicy?: ForeignRewritePolicy,
  facts?: FactSources,
  walk: Copying = reading(true),
): Verdict.Verdict<Node.Refusal> => {
  const tracker = createEvidenceTracker()
  return Settled.$match(
    settleWithTracker(node, partialEnv, foreign, rewritePolicy, facts, tracker, walk),
    {
      Known: ({ value }) => {
        if (!tracker.used) return knownVerdict(value)
        if (value === true) return Verdict.True<Node.Refusal>(tracker.evidence)
        const concrete = settleNode(node, partialEnv, foreign, rewritePolicy, undefined, walk)
        if (Settled.$is('Known')(concrete)) return knownVerdict(concrete.value)
        const detail = 'facts refute it over an approximation'
        return Verdict.Unknown(detail, Option.some({ kind: 'unreplayed', detail }))
      },
      Open: ({ verdict }) => verdict,
    },
  )
}
