/**
 * Shared fact-querying and specialization receipt tracing for partial
 * evaluation (`ops/residualize.ts`) and partial judgement (`ops/judge.ts`).
 *
 * Keeps both readers under one contract: only `True` and `False` verdicts,
 * resolved `Match` decisions, and proven constants shrink a term, and every
 * applied fact records its source's assumptions into the receipt.
 */
import { Option, type SchemaAST } from 'effect'
import * as Node from '../node.js'
import * as Verdict from '../verdict.js'
import {
  Applied,
  Assumption,
  FactMatch,
  type ClaimObserver,
  type FactSource,
  type FactSources,
  type LeftAlone,
  type LeftAloneReason,
  type Receipt,
} from './factSource.js'
import { kindOf } from './kind.js'

/** A `total` claim checked inside `cannotRefuse`, flushed only if the enclosing rewrite fires. */
export interface PendingClaim {
  readonly term: Node.Node
  readonly op: Node.ForeignOp
  readonly claim: Parameters<ClaimObserver['onClaimApplied']>[1]
  readonly assurance: Parameters<ClaimObserver['onClaimApplied']>[2]
  readonly evidence: Parameters<ClaimObserver['onClaimApplied']>[3]
}

/** Mutable audit trace collected during one `specializeNode` pass. */
export interface Trace {
  readonly assumptions: Array<Assumption>
  readonly schemaIds: Map<SchemaAST.AST, number>
  readonly seenAssumptions: Set<string>
  readonly applied: Array<Applied>
  readonly leftAlone: Array<LeftAlone>
  pendingTotals: Array<PendingClaim>
}

export const createTrace = (): Trace => ({
  assumptions: [],
  schemaIds: new Map(),
  seenAssumptions: new Set(),
  applied: [],
  leftAlone: [],
  pendingTotals: [],
})

/** Minimal sink implemented by both `Trace` (for receipts) and `judgeNode` (for proof evidence). */
export interface FactSink {
  readonly onFact: (
    source: FactSource,
    term: Node.Node,
    outcome: 'true' | 'false' | 'case' | 'null' | 'fallback' | 'constant',
    value: unknown,
    evidence: Option.Option<Verdict.ProofEvidence>,
  ) => void
  readonly onUnknown?: (
    term: Node.Node,
    reason: string,
    obligation: Option.Option<Verdict.Obligation>,
  ) => void
}

/** Evidence tracker for `judgeNode` so fact-proved `True` verdicts carry their proof evidence. */
export interface FactEvidenceTracker {
  used: boolean
  evidence: Option.Option<Verdict.ProofEvidence>
}

export const createEvidenceTracker = (): FactEvidenceTracker => ({
  used: false,
  evidence: Option.none(),
})

export const trackerSink = (tracker: FactEvidenceTracker): FactSink => ({
  onFact: (_source, _term, _outcome, _value, evidence) => {
    tracker.used = true
    if (Option.isSome(evidence)) tracker.evidence = evidence
  },
})

const assumptionKey = (trace: Trace, assumption: Assumption): string =>
  Assumption.$match(assumption, {
    Schema: ({ at, schema, scope }) => {
      let id = trace.schemaIds.get(schema.ast)
      if (id === undefined) {
        id = trace.schemaIds.size
        trace.schemaIds.set(schema.ast, id)
      }
      return `Schema:${id}:${JSON.stringify(at)}:${scope}`
    },
    Invariant: ({ expr, scope }) => `Invariant:${Node.termKey(expr)}:${scope}`,
    External: ({ source, detail, condition }) => `External:${source}:${detail}:${condition}`,
  })

const recordAssumptions = (trace: Trace, list: ReadonlyArray<Assumption>): void => {
  for (const assumption of list) {
    const key = assumptionKey(trace, assumption)
    if (!trace.seenAssumptions.has(key)) {
      trace.seenAssumptions.add(key)
      trace.assumptions.push(assumption)
    }
  }
}

export const recordLeftAlone = (
  trace: Trace | undefined,
  term: Node.Node,
  reason: LeftAloneReason,
  detail: string,
  obligation: Option.Option<Verdict.Obligation> = Option.none(),
): void => {
  if (trace === undefined) return
  trace.leftAlone.push({ term, reason, detail, obligation })
}

export const flushPendingTotals = (trace: Trace | undefined): void => {
  if (trace === undefined || trace.pendingTotals.length === 0) return
  for (const entry of trace.pendingTotals) {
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
  trace.pendingTotals = []
}

export const discardPendingTotals = (trace: Trace | undefined): void => {
  if (trace !== undefined) trace.pendingTotals = []
}

/** Build a `FactSink` writing every applied fact and its assumptions into `trace`. */
export const traceSink = (trace: Trace | undefined): FactSink | undefined =>
  trace === undefined
    ? undefined
    : {
        onFact: (source, term, outcome, value, evidence) => {
          recordAssumptions(trace, source.assumptions)
          trace.applied.push(
            Applied.Fact({ term, source: source.source, outcome, value, evidence }),
          )
        },
        onUnknown: (term, reason, obligation) => {
          recordLeftAlone(trace, term, 'fact-unknown', reason, obligation)
        },
      }

const isFactList = (value: FactSources): value is ReadonlyArray<FactSource> => Array.isArray(value)

export const normalizeFacts = (facts: FactSources | undefined): ReadonlyArray<FactSource> =>
  facts === undefined ? [] : isFactList(facts) ? facts : [facts]

export const narrowFacts = (
  sources: ReadonlyArray<FactSource>,
  cond: Node.Node,
  truth: boolean,
): ReadonlyArray<FactSource> =>
  sources.map(source => (source.narrow === undefined ? source : source.narrow(cond, truth)))

const isBooleanCall = (op: Node.AnyOp, built: Node.Node): boolean =>
  op.returns === 'boolean' ||
  (op.returns === 'operand' && Option.exists(kindOf(built), kind => kind === 'boolean'))

/** Try settling an open `Path` via constants or boolean facts. */
export const settlePathWithFacts = (
  path: Node.PathNode,
  sources: ReadonlyArray<FactSource>,
  sink: FactSink | undefined,
): Option.Option<unknown> => {
  if (sources.length === 0) return Option.none()
  const constVal = constantWithFacts(path, sources, sink)
  if (Option.isSome(constVal)) return constVal
  return Option.exists(kindOf(path), kind => kind === 'boolean')
    ? decideWithFacts(path, undefined, sources, sink)
    : Option.none()
}

/** Try settling an open `Call` via boolean or constant facts. */
export const settleCallFacts = (
  built: Node.Call,
  fallback: Node.Node | undefined,
  sources: ReadonlyArray<FactSource>,
  sink: FactSink | undefined,
): Option.Option<unknown> => {
  if (sources.length === 0) return Option.none()
  return isBooleanCall(built.op, built)
    ? decideWithFacts(built, fallback, sources, sink)
    : constantWithFacts(built, sources, sink)
}

/** Decide an open `If` condition not already queried as a boolean call or path. */
export const decideIfCondWithFacts = (
  cond: Node.Node,
  originalCond: Node.Node,
  atRootEnv: boolean,
  sources: ReadonlyArray<FactSource>,
  sink: FactSink | undefined,
): Option.Option<boolean> => {
  if (sources.length === 0) return Option.none()
  const alreadyChecked =
    (Node.$is('Call')(cond) && isBooleanCall(cond.op, cond)) ||
    (Node.$is('Path')(cond) && Option.exists(kindOf(cond), kind => kind === 'boolean'))
  if (alreadyChecked) return Option.none()
  return decideWithFacts(
    cond,
    atRootEnv && cond !== originalCond ? originalCond : undefined,
    sources,
    sink,
  )
}

/** Narrow active fact sources for the `then` and `otherwise` arms of an unresolved `If`. */
export const narrowBranchFacts = (
  sources: ReadonlyArray<FactSource>,
  cond: Node.Node | undefined,
): readonly [ReadonlyArray<FactSource>, ReadonlyArray<FactSource>] =>
  sources.length > 0 && cond !== undefined
    ? [narrowFacts(sources, cond, true), narrowFacts(sources, cond, false)]
    : [sources, sources]

/** Try deciding an unresolved `any`/`every` fold with facts. */
export const settleRowsWithFacts = (
  foldId: Node.RowsFold,
  built: Node.Rows | undefined,
  sources: ReadonlyArray<FactSource>,
  sink: FactSink | undefined,
): Option.Option<boolean> =>
  built !== undefined && sources.length > 0 && (foldId === 'any' || foldId === 'every')
    ? decideWithFacts(built, undefined, sources, sink)
    : Option.none()

export const decideWithFacts = (
  candidate: Node.Node,
  fallback: Node.Node | undefined,
  sources: ReadonlyArray<FactSource>,
  sink: FactSink | undefined,
): Option.Option<boolean> => {
  let lastUnknown: Extract<Verdict.Verdict<never>, { readonly _tag: 'Unknown' }> | undefined
  const tryNode = (target: Node.Node): Option.Option<boolean> => {
    for (const source of sources) {
      const verdict = source.decide(target)
      if (Verdict.isTrue(verdict)) {
        const evidence = Option.orElse(verdict.evidence, () =>
          Option.fromUndefinedOr(source.evidence),
        )
        sink?.onFact(source, target, 'true', true, evidence)
        return Option.some(true)
      }
      if (Verdict.isFalse(verdict)) {
        sink?.onFact(source, target, 'false', false, Option.fromUndefinedOr(source.evidence))
        return Option.some(false)
      }
      lastUnknown = verdict
    }
    return Option.none()
  }
  const direct = tryNode(candidate)
  if (Option.isSome(direct)) return direct
  if (fallback !== undefined) {
    const recovered = tryNode(fallback)
    if (Option.isSome(recovered)) return recovered
  }
  if (lastUnknown !== undefined) {
    sink?.onUnknown?.(candidate, lastUnknown.reason, lastUnknown.obligation)
  }
  return Option.none()
}

export const constantWithFacts = (
  candidate: Node.Node,
  sources: ReadonlyArray<FactSource>,
  sink: FactSink | undefined,
): Option.Option<unknown> => {
  for (const source of sources) {
    if (source.constant === undefined) continue
    const found = source.constant(candidate)
    if (Option.isSome(found)) {
      const raw = found.value.value
      const value = raw === undefined ? null : Object.is(raw, -0) ? 0 : raw
      sink?.onFact(source, candidate, 'constant', value, found.value.evidence)
      return Option.some(value)
    }
  }
  return Option.none()
}

export const matchWithFacts = (
  on: Node.Node,
  match: Node.Match,
  sources: ReadonlyArray<FactSource>,
  sink: FactSink | undefined,
): Option.Option<{ readonly arm: Node.Node } | { readonly value: null }> => {
  const labels = match.cases.map(([label]) => label)
  for (const source of sources) {
    if (source.matchCase === undefined) continue
    const found = source.matchCase(on, labels)
    if (Option.isNone(found)) continue
    const resolved = FactMatch.$match(found.value, {
      Case: ({ label, evidence }) => {
        const entry = match.cases.find(([caseLabel]) => caseLabel === label)
        if (entry === undefined) return Option.none()
        sink?.onFact(source, on, 'case', label, evidence)
        return Option.some({ arm: entry[1] })
      },
      Null: ({ evidence }) => {
        sink?.onFact(source, on, 'null', null, evidence)
        return Option.some(
          Option.isSome(match.otherwise) ? { arm: match.otherwise.value } : { value: null },
        )
      },
      Fallback: ({ evidence }) => {
        if (Option.isNone(match.otherwise)) return Option.none()
        sink?.onFact(source, on, 'fallback', null, evidence)
        return Option.some({ arm: match.otherwise.value })
      },
    })
    if (Option.isSome(resolved)) return resolved
  }
  return Option.none()
}

const collectReachable = (root: Node.Node): ReadonlySet<Node.Node> => {
  const seen = new Set<Node.Node>()
  const pending: Array<Node.Node> = [root]
  while (pending.length > 0) {
    const current = pending.pop()!
    if (seen.has(current)) continue
    seen.add(current)
    Node.$match(current, {
      Lit: () => {},
      Path: () => {},
      Opaque: () => {},
      Call: ({ args }) => {
        for (const arg of args) pending.push(arg)
      },
      If: ({ cond, then, otherwise }) => {
        pending.push(cond, then, otherwise)
      },
      Match: ({ on, cases, otherwise }) => {
        pending.push(on)
        for (const [, arm] of cases) pending.push(arm)
        if (Option.isSome(otherwise)) pending.push(otherwise.value)
      },
      Rows: rows => {
        pending.push(Node.rowsSource(rows.over))
        for (const part of Node.rowsBody(rows)) pending.push(part)
      },
    })
  }
  return seen
}

export const finalizeReceipt = (root: Node.Node, trace: Trace): Receipt => {
  const reachable = collectReachable(root)
  const seenLeft = new Set<string>()
  const leftAlone: Array<LeftAlone> = []
  for (const entry of trace.leftAlone) {
    if (!reachable.has(entry.term)) continue
    const dedupe = `${Node.termKey(entry.term)}:${entry.reason}`
    if (seenLeft.has(dedupe)) continue
    seenLeft.add(dedupe)
    leftAlone.push(entry)
  }
  return {
    assumptions: trace.assumptions,
    applied: trace.applied,
    leftAlone,
  }
}
