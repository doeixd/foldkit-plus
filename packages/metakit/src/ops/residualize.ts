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
import { Option, Schema, SchemaAST } from 'effect'
import * as Node from '../node.js'
import { keyWithin } from '../nodeKey.js'
import * as Path from '../path.js'
import {
  applyCallOp,
  evalNode,
  ifArm,
  matchArm,
  normalizeRead,
  readsArgNodes,
  type ForeignImplementations,
} from './eval.js'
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
import { applyForeign } from './foreignCall.js'
import {
  callCannotRefuse,
  cannotRefuse,
  isPortableRead,
  isSafeRead,
  kindOf,
  partialFoldCannotRefuse,
  readsAlike,
} from './kind.js'
import { nullBesideUnrefused, rewrite } from './laws.js'
import { lookupHeld, lookupPartial, lookupRead } from './partial.js'
import { reading } from '../copyWalk.js'
import type { ForeignRewritePolicy } from './rewritePolicy.js'
import { nodeListAst } from '../writeHoldsJoin.js'

/**
 * The arguments of a call left partly unknown, with the list operand kept as given where the op
 * writes through that node's Schema (`arr.with`, `arr.append`) and its residual is not a read,
 * which alone carries a Schema whatever is known: a literal, or a node that may hold one (an `If`
 * whose arms were read, an `arr.at` or `keep` of a known list) would drop it. The residual writes
 * as the call does, refusing the null a text element refuses and keeping a set element a set.
 * The judge keeps the same operand (`keptOperand`). A call whose arguments are all known folds
 * with its given nodes (`applyCallOp`), so it is not this case.
 */
const keepReadOperand = (
  op: Node.AnyOp,
  args: ReadonlyArray<Node.Node>,
  nextArgs: ReadonlyArray<Node.Node>,
): ReadonlyArray<Node.Node> =>
  !Node.isForeign(op) &&
  readsArgNodes(op) &&
  nextArgs.length > 0 &&
  !Node.$is('Path')(nextArgs[0]!) &&
  Option.isSome(nodeListAst(args[0]!))
    ? [args[0]!, ...nextArgs.slice(1)]
    : nextArgs

const astOfNode = (node: Node.Node): Option.Option<SchemaAST.AST> =>
  Node.$is('Path')(node)
    ? node.ast
    : Node.$is('Call')(node) && Node.isForeign(node.op) && node.op.result !== undefined
      ? // A foreign call may evaluate to null (strict null propagation or implementation returning null).
        Option.some(Schema.NullOr(node.op.result).ast)
      : Option.none()

/** A node as the laws see it, before a policy says which foreign calls cannot refuse. */
export const nodeView: Node.View<Node.Node> = {
  known: node => (Node.$is('Lit')(node) ? Option.some(node.value) : Option.none()),
  kind: kindOf,
  cannotRefuse,
  isRead: Node.$is('Path'),
  isPortableRead,
  safe: isSafeRead,
  unary: node =>
    Node.$is('Call')(node) && node.args.length === 1
      ? {
          id: Node.isForeign(node.op) ? Node.foreignName(node.op) : node.op.id,
          arg: node.args[0]!,
        }
      : undefined,
  same: (left, right) =>
    Node.key(left) === Node.key(right) &&
    keyWithin(left, [], true) === keyWithin(right, [], true) &&
    readsAlike(left, right),
  ast: astOfNode,
}

type BoundHint = { readonly lowerBound: number; readonly cannotRefuse: boolean }

const viewFor = (
  foreign: ForeignImplementations,
  rewritePolicy?: ForeignRewritePolicy,
  trace?: Trace,
  bounds?: WeakMap<Node.Node, BoundHint>,
): Node.View<Node.Node> => {
  const observed: ObservedRewritePolicy | undefined = rewritePolicy
  const nodeCannotRefuse = (node: Node.Node): boolean => {
    const hinted = bounds?.get(node)
    if (hinted !== undefined) return hinted.cannotRefuse
    if (!Node.$is('Call')(node)) return cannotRefuse(node)
    if (Node.isForeign(node.op)) {
      if (observed === undefined) return false
      if (trace !== undefined && observed.callCannotRefuseObserved !== undefined) {
        return observed.callCannotRefuseObserved(residualView, node.op, node.args, foreign, {
          onClaimApplied: (op, claim, assurance, evidence) => {
            trace.pendingTotals.push({ term: node, op, claim, assurance, evidence })
          },
          onClaimLeftAlone: () => {},
        })
      }
      return observed.callCannotRefuse(residualView, node.op, node.args, foreign)
    }
    return (
      cannotRefuse(node) ||
      callCannotRefuse(
        node.op,
        node.args.map(arg => [nodeCannotRefuse(arg), kindOf(arg)] as const),
      )
    )
  }
  const residualView: Node.View<Node.Node> = {
    ...nodeView,
    cannotRefuse: nodeCannotRefuse,
    lowerBound: node => Option.map(Option.fromUndefinedOr(bounds?.get(node)), b => b.lowerBound),
  }
  return residualView
}

const hasAbsorbingLit = (op: Node.Op, args: ReadonlyArray<Node.Node>): boolean => {
  const absorbing = op.properties.absorbing
  if (absorbing === undefined || args.length !== 2) return false
  const isLit = (node: Node.Node): boolean =>
    Node.$is('Lit')(node) &&
    (Object.is(node.value, absorbing.value) || (node.value === 0 && absorbing.value === 0))
  return (
    ((absorbing.side === 'left' || absorbing.side === 'both') && isLit(args[0]!)) ||
    ((absorbing.side === 'right' || absorbing.side === 'both') && isLit(args[1]!))
  )
}

const runSpecialize = (
  node: Node.Node,
  partialEnv: unknown,
  foreign: ForeignImplementations,
  rewritePolicy: ForeignRewritePolicy | undefined,
  facts: FactSources | undefined,
  trace: Trace | undefined,
): Node.Node => {
  // The caller's environment is read once (`readOnce.ts`); a property no walk reads is not known.
  const reads = reading()
  const bounds = new WeakMap<Node.Node, BoundHint>()
  const residual = viewFor(foreign, rewritePolicy, trace, bounds)
  const observed: ObservedRewritePolicy | undefined = rewritePolicy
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
  const given = new Set<Node.Node>()
  const visit = (
    current: Node.Node,
    env: unknown,
    activeFacts: ReadonlyArray<FactSource>,
    inBranch = false,
  ): Node.Node => {
    given.add(current)
    const made = visitOnce(current, env, activeFacts, inBranch)
    return given.has(made) ? made : madeFrom(made, current)
  }

  const visitOnce = (
    current: Node.Node,
    env: unknown,
    activeFacts: ReadonlyArray<FactSource>,
    inBranch: boolean,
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
          onSome: value => Node.Lit({ value }),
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
        const visited = args.map(arg => visit(arg, env, activeFacts, inBranch))
        const nextArgs = visited.every(Node.$is('Lit'))
          ? visited
          : keepReadOperand(op, args, visited)
        discardPendingTotals(trace)
        if (nullBesideUnrefused(residual, op, nextArgs)) {
          flushPendingTotals(trace)
          return Node.Lit({ value: null })
        }
        discardPendingTotals(trace)

        if (Node.isForeign(op)) {
          const key = Node.foreignName(op)
          if (!Object.hasOwn(foreign, key)) {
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
          if (nextArgs.every(Node.$is('Lit'))) {
            return Node.Lit({
              value: applyForeign(
                op,
                nextArgs.map(arg => arg.value),
                foreign,
              ),
            })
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

        if (nextArgs.every(Node.$is('Lit'))) {
          return Node.Lit({
            value: applyCallOp(
              op,
              nextArgs.map(arg => arg.value),
              args,
            ),
          })
        }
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
            ? visit(taken.arm, env, activeFacts, inBranch)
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
          return visit(decided.value ? branch.then : branch.otherwise, env, activeFacts, inBranch)
        }
        const [thenFacts, elseFacts] = narrowBranchFacts(activeFacts, cond)
        return Node.If({
          cond,
          then: visit(branch.then, env, thenFacts, true),
          otherwise: visit(branch.otherwise, env, elseFacts, true),
        })
      },
      Match: match => {
        const on = visit(match.on, env, activeFacts, inBranch)
        if (Node.$is('Lit')(on)) {
          const taken = matchArm(match, evalNode(on, undefined))
          return 'arm' in taken
            ? visit(taken.arm, env, activeFacts, inBranch)
            : Node.Lit({ value: taken.value })
        }
        if (activeFacts.length > 0) {
          const matched = matchWithFacts(on, match, activeFacts, sink)
          if (Option.isSome(matched)) {
            return 'arm' in matched.value
              ? visit(matched.value.arm, env, activeFacts, inBranch)
              : Node.Lit({ value: matched.value.value })
          }
        }
        return Node.Match({
          on,
          cases: match.cases.map(
            ([value, arm]) => [value, visit(arm, env, activeFacts, true)] as const,
          ),
          otherwise: Option.map(match.otherwise, arm => visit(arm, env, activeFacts, true)),
        })
      },
      Opaque: opaque => {
        if (
          !inBranch &&
          Option.isSome(opaque.reads) &&
          opaque.reads.value.every(segments =>
            Option.isSome(lookupPartial(env, segments, Option.none(), false, reads)),
          )
        ) {
          const value = opaque.run(env, foreign, (body, at) => evalNode(body, at, foreign))
          return Node.Lit({ value: value === undefined ? null : normalizeRead(value) })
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
        const unknown = Node.unknownFold(rows)
        if (Option.isSome(unknown)) return Node.Lit({ value: unknown.value })
        return rows.fold.judge(
          rows,
          env,
          {
            judge: (inner, innerEnv) => visit(inner, innerEnv, activeFacts, inBranch),
            known: residual.known,
            value: value => Node.Lit({ value }),
            kept: (kept, source, outer, lowerBound) => {
              const built = Node.mapRows(
                kept,
                () => source,
                body => visit(body, outer, activeFacts, true),
              )
              if (lowerBound !== undefined) {
                bounds.set(built, { lowerBound, cannotRefuse: partialFoldCannotRefuse(kept) })
              }
              const decided = settleRowsWithFacts(kept.fold.id, built, activeFacts, sink)
              return Option.isSome(decided) ? Node.Lit({ value: decided.value }) : built
            },
          },
          path => lookupHeld(env, path, reads),
          foreign,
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
  foreign: ForeignImplementations = {},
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
  foreign: ForeignImplementations = {},
  rewritePolicy?: ForeignRewritePolicy,
  facts?: FactSources,
): { readonly node: Node.Node; readonly receipt: Receipt } => {
  const trace = createTrace()
  const result = runSpecialize(node, partialEnv, foreign, rewritePolicy, facts, trace)
  return { node: result, receipt: finalizeReceipt(result, trace) }
}
