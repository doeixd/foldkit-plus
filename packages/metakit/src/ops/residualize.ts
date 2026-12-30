/**
 * Partial evaluation (`residualizeNode`) and receipt-bearing specialization
 * (`specializeNode`) over a partially known environment and optional static
 * facts (`FactSource`).
 *
 * A call whose arguments are all known is evaluated; otherwise each
 * operator's own rule and properties shrink it. When a `FactSource` is given,
 * `True` and `False` verdicts, `Match` decisions and proven constants shrink
 * the term further, recording every assumption used, every fact or foreign
 * claim applied, and what was left alone and why in the `Receipt`.
 *
 * Strictly separates epistemic `Unknown` (a missing environment slice or
 * opaque term) from object-level `null` (a known runtime value): `{ row: { x: null } }`
 * folds `row.x` to `Lit(null)`, never to `Unknown`.
 */
import { ifArm } from '../ifArm.js'
import { Option } from 'effect'
import * as Node from '../node.js'
import type { Authentic } from '../made.js'
import { askNode } from '../nodeTree.js'
import { askParts } from '../optionReads.js'
import * as Path from '../path.js'
import {
  runOpaque,
  evalNode,
  evaluateWith,
  readsRows,
  isRefusedRead,
  takesReading,
  type ForeignImplementations,
} from './eval.js'
import { matchArm } from './matchArm.js'
import {
  createTrace,
  decideIfCondWithFacts,
  discardPendingTotals,
  finalizeReceipt,
  flushPendingTotals,
  matchWithFacts,
  narrowBranchFacts,
  normalizeFacts,
  recordLeftAlone,
  settleCallFacts,
  settlePathWithFacts,
  settleRowsWithFacts,
  traceSink,
  type PendingClaim,
  type Trace,
} from './factQuery.js'
import {
  Applied,
  type FactSource,
  type FactSources,
  type ObservedRewritePolicy,
  type Receipt,
} from './factSource.js'
import { madeFrom } from '../passes/origin.js'
import { fitsLiteral, holdsSomeOfNothing, unheld, unheldLiteral } from '../unheld.js'
import { openedWhole } from '../termValue.js'
import { hasAbsorbingLit, madeOfLiterals, makesShort, passesOn } from './foldedCalls.js'
import { partialFoldCannotRefuse } from './kind.js'
import { nullBesideUnrefused, rewrite } from './laws.js'
import { type BoundHint, viewFor } from './nodeView.js'
import {
  answeredBeside,
  applyKnown,
  heldArgument,
  noteRows,
  lookupSource,
  lookupPartial,
  lookupRead,
  refusedForRow,
} from './partial.js'
import { asksHeld } from './foreignArgument.js'
import { reading } from '../copyWalk.js'
import { givesTwoWays, readsTwoWays } from './passedOn.js'
import { applyForeign, frameOf, EMPTY_FOREIGN, foreignEntry } from '../implementationTable.js'
import type { ForeignRewritePolicy } from './rewritePolicy.js'
import { argsWait, holdsRow } from './waits.js'

/**
 * `visited`, or the term it was visited from where that is a refused read: what is left of the term
 * around it may pass the value on, or look at another part of it, and then it is not refused.
 */
const keptRead = (written: Node.Node, visited: Node.Node): Node.Node =>
  Node.$is('Lit')(visited) && isRefusedRead(visited.value) ? written : visited

const runSpecialize = (
  given: Node.Node,
  partialEnv: unknown,
  givenForeign: ForeignImplementations,
  givenPolicy: ForeignRewritePolicy | undefined,
  facts: FactSources | undefined,
  trace: Trace | undefined,
): Node.Node => {
  const node = askNode(given)
  if (Node.isRefusal(node)) return Node.Lit({ value: node })
  const parts = askParts(givenForeign, givenPolicy)
  if (!parts.ok) return Node.Lit({ value: parts.refusal })
  const { foreign, rewritePolicy } = parts
  // The caller's environment is read once (`readOnce.ts`); a property no walk reads is not known.
  const reads = reading(true)
  const bounds = new WeakMap<Node.Node, BoundHint>()
  const residual = viewFor(foreign, rewritePolicy, trace, bounds)
  const observed: (ObservedRewritePolicy & Authentic<ForeignRewritePolicy>) | undefined =
    rewritePolicy
  const initialFacts = normalizeFacts(facts)
  const sink = traceSink(trace)

  const settleCallWithFacts = (
    built: Node.Call,
    fallback: Node.Node | undefined,
    activeFacts: ReadonlyArray<FactSource>,
  ): Node.Node =>
    Option.match(settleCallFacts(built, fallback, activeFacts, sink), {
      onNone: () => built,
      onSome: value => Node.Lit({ value }),
    })

  // The nodes this run was handed. A node `visit` returns that is not among them is one it built
  // (or a child's rebuild, which `madeFrom` leaves with its own record).
  const handed = new Set<Node.Node>()
  /** The literal of `value`, which `from` gives; `from` itself where no literal holds it. */
  const literalOf = (value: unknown, from: Node.Node): Node.Node => {
    if (!fitsLiteral(value)) return from
    const plain = unheldLiteral(value, reads, 'residual')
    return Option.isSome(plain) ? Node.Lit({ value: plain.value }) : from
  }
  let envLoses: boolean | undefined
  /** Whether a literal of what `at` gives could not say which way a part of it held nothing. */
  const losesHeld = (at: Node.Node): boolean =>
    givesTwoWays(at) ||
    (Option.isSome(readsTwoWays(at)) && (envLoses ??= holdsSomeOfNothing(partialEnv, reads)))
  const visit = (
    current: Node.Node,
    env: unknown,
    activeFacts: ReadonlyArray<FactSource>,
    inBranch = false,
    waits = false,
  ): Node.Node => {
    handed.add(current)
    const made = visitOnce(current, env, activeFacts, inBranch, waits)
    if (Node.$is('Lit')(made)) {
      const given = made.value
      if (
        made !== current &&
        typeof given === 'object' &&
        given !== null &&
        !Node.isRefusal(given) &&
        losesHeld(current)
      ) {
        recordLeftAlone(
          trace,
          current,
          'missing-env',
          'a value that holds nothing in two ways, which a literal cannot say',
          Option.none(),
        )
        return current
      }
      const value = unheld(made.value, reads)
      if (!Object.is(value, made.value))
        return madeFrom(Node.Lit({ value, label: made.label }), current)
    }
    return handed.has(made) ? made : madeFrom(made, current)
  }

  const visitOnce = (
    current: Node.Node,
    env: unknown,
    activeFacts: ReadonlyArray<FactSource>,
    inBranch: boolean,
    waits: boolean,
  ): Node.Node =>
    Node.$match(current, {
      Lit: lit =>
        lit.value === undefined
          ? Node.Lit({ value: null })
          : Object.is(lit.value, -0)
            ? Node.Lit({ value: 0 })
            : lit,
      Path: path =>
        Option.match(lookupRead(env, path, reads), {
          onSome: value => (waits && holdsRow(value) ? path : literalOf(value, path)),
          onNone: () => {
            const settled = settlePathWithFacts(path, activeFacts, sink)
            if (Option.isSome(settled)) return Node.Lit({ value: settled.value })
            const formatted = Path.format(path.segments)
            recordLeftAlone(
              trace,
              path,
              'missing-env',
              `missing environment: ${formatted}`,
              Option.some({ kind: 'missing-env', detail: formatted }),
            )
            return path
          },
        }),
      Call: ({ op, args }) => {
        const ofArgs = argsWait(op, waits)
        const visited = args.map((arg, index) =>
          visit(arg, env, activeFacts, inBranch, ofArgs || asksHeld(op, index)),
        )
        const list = readsRows(op, args)
        const [first] = visited
        const isKeptGiven =
          list !== undefined &&
          first?._tag === 'Lit' &&
          refusedForRow(env, list, first.value, reads)
        const isOpen = visited.some(arg => !Node.$is('Lit')(arg))
        const nextArgs = visited.map((arg, index) =>
          isKeptGiven && index === 0
            ? args[0]!
            : isOpen && takesReading(op, index)
              ? keptRead(args[index]!, arg)
              : arg,
        )
        discardPendingTotals(trace)
        const beside =
          waits || isKeptGiven
            ? Option.none()
            : answeredBeside(
                op,
                args,
                visited.map(arg => (Node.$is('Lit')(arg) ? arg.value : undefined)),
                env,
                foreign,
                reads,
              )
        if (Option.isSome(beside)) return literalOf(beside.value, current)
        if (nullBesideUnrefused(residual, op, nextArgs)) {
          flushPendingTotals(trace)
          return Node.Lit({ value: null })
        }
        discardPendingTotals(trace)

        if (Node.isForeign(op)) {
          const key = Node.foreignName(op)
          if (foreignEntry(foreign, key) === undefined) {
            const built = Node.Call({ op, args: nextArgs })
            recordLeftAlone(
              trace,
              built,
              'missing-implementation',
              `no implementation of ${key}`,
              Option.some({ kind: 'unsupported', detail: key }),
            )
            return built
          }
          // A literal is a plain value: such an argument stays the read, and is known by what is held there.
          const known = Option.all(
            nextArgs.map((arg, index) =>
              Node.$is('Lit')(arg)
                ? Option.some(arg.value)
                : asksHeld(op, index)
                  ? heldArgument(op, index, args[index]!, env, foreign, reads)
                  : Option.none(),
            ),
          )
          if (Option.isSome(known)) {
            return literalOf(
              applyForeign(op, known.value, foreign, frameOf(foreign, reads)),
              current,
            )
          }
          const claimNotes: Array<{
            readonly reason: 'unverified-claim' | 'no-schema' | 'may-refuse'
            readonly detail: string
          }> = []
          const claimApplied: Array<PendingClaim> = []
          const rewritten =
            observed === undefined
              ? Option.none<Node.Rewrite<Node.Node>>()
              : trace !== undefined && observed.rewriteObserved !== undefined
                ? observed.rewriteObserved(residual, op, nextArgs, foreign, {
                    onClaimApplied: (appliedOp, claim, assurance, evidence) => {
                      claimApplied.push({
                        term: current,
                        op: appliedOp,
                        claim,
                        assurance,
                        evidence,
                      })
                    },
                    onClaimLeftAlone: (reason, detail) => {
                      claimNotes.push({ reason, detail })
                    },
                  })
                : observed.rewrite(residual, op, nextArgs, foreign)
          if (Option.isSome(rewritten)) {
            flushPendingTotals(trace)
            if (trace !== undefined) {
              for (const entry of claimApplied) {
                trace.applied.push(
                  Applied.Claim({
                    term: entry.term,
                    operation: entry.op,
                    claim: entry.claim,
                    assurance: entry.assurance,
                    evidence: entry.evidence,
                  }),
                )
              }
            }
            const made = rewritten.value
            if ('value' in made) return Node.Lit({ value: made.value })
            if ('call' in made) {
              const rewrittenCall = Node.Call({
                op: made.call,
                args: [made.operand, Node.Lit({ value: made.literal })],
              })
              return settleCallWithFacts(
                rewrittenCall,
                env === partialEnv ? current : undefined,
                activeFacts,
              )
            }
            return made.operand
          }
          discardPendingTotals(trace)
          const built = Node.Call({ op, args: nextArgs })
          if (trace !== undefined) {
            if (claimNotes.length > 0) {
              for (const note of claimNotes) recordLeftAlone(trace, built, note.reason, note.detail)
            } else if (
              observed === undefined &&
              (op.claims.identity !== undefined ||
                op.claims.absorbing !== undefined ||
                op.claims.idempotent === true)
            ) {
              recordLeftAlone(
                trace,
                built,
                'unverified-claim',
                `${key}: declared claims require a rewritePolicy`,
              )
            }
          }
          const changed = nextArgs.some((arg, index) => arg !== args[index])
          return settleCallWithFacts(
            built,
            changed && env === partialEnv ? current : undefined,
            activeFacts,
          )
        }

        const known = Option.all(
          nextArgs.map(arg =>
            Node.$is('Lit')(arg)
              ? Option.some(arg.value)
              : passesOn(op)
                ? Option.none()
                : Option.map(madeOfLiterals(arg), made =>
                    openedWhole(evaluateWith(foreign, reads)(made, env, 'term')),
                  ),
          ),
        )
        // A literal record holds no more than its keys: what one was given nothing for, only its term says.
        if (Option.isSome(known) && !makesShort(op, nextArgs))
          return literalOf(
            applyKnown(op, known.value, args, env, reads),
            Node.Call({ op, args: nextArgs }),
          )
        const rewritten = rewrite(residual, op, nextArgs)
        if (Option.isSome(rewritten)) {
          flushPendingTotals(trace)
          const made = rewritten.value
          if ('value' in made) return Node.Lit({ value: made.value })
          if ('call' in made) {
            const rewrittenCall = Node.Call({
              op: made.call,
              args: [made.operand, Node.Lit({ value: made.literal })],
            })
            return settleCallWithFacts(
              rewrittenCall,
              env === partialEnv ? current : undefined,
              activeFacts,
            )
          }
          return made.operand
        }
        discardPendingTotals(trace)
        const built = Node.Call({ op, args: nextArgs })
        const changed = nextArgs.some((arg, index) => arg !== args[index])
        const settled = settleCallWithFacts(
          built,
          changed && env === partialEnv ? current : undefined,
          activeFacts,
        )
        if (settled !== built) return settled
        if (trace !== undefined && hasAbsorbingLit(op, nextArgs)) {
          recordLeftAlone(
            trace,
            built,
            'may-refuse',
            `${op.id}: sibling operand may refuse`,
            Option.some({ kind: 'refused', detail: op.id }),
          )
        }
        return built
      },
      // No `if c then a else a -> a`: a null or refused `c` gives neither.
      If: branch => {
        const cond = visit(branch.cond, env, activeFacts, inBranch)
        if (Node.$is('Lit')(cond)) {
          const taken = ifArm(branch, evalNode(cond, undefined))
          return 'arm' in taken
            ? visit(taken.arm, env, activeFacts, inBranch, waits)
            : Node.Lit({ value: taken.value })
        }
        const decided = decideIfCondWithFacts(
          cond,
          branch.cond,
          env === partialEnv,
          activeFacts,
          sink,
        )
        if (Option.isSome(decided)) {
          const arm = decided.value ? branch.then : branch.otherwise
          return visit(arm, env, activeFacts, inBranch, waits)
        }
        const [thenFacts, elseFacts] = narrowBranchFacts(activeFacts, cond)
        return Node.If({
          cond,
          then: keptRead(branch.then, visit(branch.then, env, thenFacts, true, waits)),
          otherwise: keptRead(
            branch.otherwise,
            visit(branch.otherwise, env, elseFacts, true, waits),
          ),
        })
      },
      Match: match => {
        const on = visit(match.on, env, activeFacts, inBranch)
        if (Node.$is('Lit')(on)) {
          const taken = matchArm(match, evalNode(on, undefined))
          return 'arm' in taken
            ? visit(taken.arm, env, activeFacts, inBranch, waits)
            : Node.Lit({ value: taken.value })
        }
        if (activeFacts.length > 0) {
          const matched = matchWithFacts(on, match, activeFacts, sink)
          if (Option.isSome(matched)) {
            return 'arm' in matched.value
              ? visit(matched.value.arm, env, activeFacts, inBranch, waits)
              : Node.Lit({ value: matched.value.value })
          }
        }
        return Node.Match({
          on,
          cases: match.cases.map(
            ([value, arm]) =>
              [value, keptRead(arm, visit(arm, env, activeFacts, true, waits))] as const,
          ),
          otherwise: Option.map(match.otherwise, arm =>
            keptRead(arm, visit(arm, env, activeFacts, true, waits)),
          ),
        })
      },
      Opaque: opaque => {
        if (
          !inBranch &&
          opaque.gives.kind === 'term' &&
          Option.isSome(opaque.reads) &&
          opaque.reads.value.every(segments =>
            Option.exists(
              lookupPartial(env, segments, Option.none(), false, reads),
              value => !Node.isRefusal(value),
            ),
          )
        ) {
          const value = runOpaque(opaque, env, foreign, reads)
          if (!waits || !holdsRow(value)) return literalOf(value, opaque)
        }
        recordLeftAlone(
          trace,
          opaque,
          'opaque',
          `opaque term "${opaque.name}"`,
          Option.some({ kind: 'opaque', detail: opaque.name }),
        )
        return opaque
      },
      Rows: rows => {
        noteRows(rows, env, foreign, reads)
        return rows.fold.judge(
          rows,
          env,
          {
            waits,
            judge: (inner, innerEnv, ofInner) =>
              visit(inner, innerEnv, activeFacts, inBranch, ofInner),
            known: residual.known,
            value: value => literalOf(value, rows),
            kept: (kept, source, outer, lowerBound) => {
              const built = Node.mapRows(
                kept,
                () => source,
                body => visit(body, outer, activeFacts, true, waits),
              )
              if (lowerBound !== undefined) {
                bounds.set(built, { lowerBound, cannotRefuse: partialFoldCannotRefuse(kept) })
              }
              const decided = settleRowsWithFacts(kept.fold.id, built, activeFacts, sink)
              return Option.isSome(decided) ? Node.Lit({ value: decided.value }) : built
            },
          },
          lookupSource(env, foreign, reads),
          foreign,
          frameOf(foreign, reads),
        )
      },
    })

  return visit(node, partialEnv, initialFacts)
}

/**
 * Partially evaluate `node` against `partialEnv` and optional `facts`,
 * substituting known paths, applying size-reducing operator laws, and
 * shrinking conditions decided by `facts`.
 */
export const residualizeNode = (
  node: Node.Node,
  partialEnv: unknown,
  foreign: ForeignImplementations = EMPTY_FOREIGN,
  rewritePolicy?: ForeignRewritePolicy,
  facts?: FactSources,
): Node.Node => runSpecialize(node, partialEnv, foreign, rewritePolicy, facts, undefined)

/**
 * Partially evaluate `node` against `partialEnv` and optional `facts`,
 * returning the residual node beside its `Receipt` (assumptions used, facts
 * and foreign claims applied with evidence, and what was left alone and why).
 */
export const specializeNode = (
  node: Node.Node,
  partialEnv: unknown,
  foreign: ForeignImplementations = EMPTY_FOREIGN,
  rewritePolicy?: ForeignRewritePolicy,
  facts?: FactSources,
): { readonly node: Node.Node; readonly receipt: Receipt } => {
  const trace = createTrace()
  const result = runSpecialize(node, partialEnv, foreign, rewritePolicy, facts, trace)
  return { node: result, receipt: finalizeReceipt(result, trace) }
}
