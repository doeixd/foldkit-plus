/**
 * Explicit facts handed to the prover (`Prove.whole` and `Prove.assume`),
 * reported in `ProofEvidence.assumptions` and keyed in `EvidenceStore`.
 */
import { Effect, Match } from 'effect'
import { fingerprint } from '../artifactCanonical.js'
import { show } from '../expr.js'
import * as Node from '../node.js'
import { toNode, wrap, type ExprInput } from '../ops/core.js'
import type { Expr } from '../path.js'
import type { Relation } from '../relation.js'
import { isTypedRelation, relationFingerprint } from '../relationHash.js'
import type * as Verdict from '../verdict.js'

/** Evidence level for a caller-supplied assumption: never `'proved'`. */
export type AssumeEvidence = 'declared' | 'trusted'

/** States that `relation`'s slot on `of` is held, `whole: true`, and its rows conform to `relation.from`. */
export interface WholeSlotFact<Env = any> {
  readonly _tag: 'WholeSlot'
  readonly of: Expr<Env, object | null>
  readonly relation: Relation<any, any>
}

/** States an invariant term as an explicit assumption for the prover. */
export interface AssumedTermFact<Env = any> {
  readonly _tag: 'Assumed'
  readonly expr: Expr<Env, boolean | null>
  readonly evidence: AssumeEvidence
  readonly reason?: string | undefined
}

/** A fact handed to the prover, always recorded in `ProofEvidence.assumptions`. */
export type ProveFact<Env = any> = WholeSlotFact<Env> | AssumedTermFact<Env>

/** State that `relation`'s slot on `of` is held, `whole: true`, and its rows conform to `relation.from`. */
export const whole = <EO, O extends To | null, To extends object, From>(
  of: ExprInput<EO, O>,
  relation: Relation<To, From>,
): ProveFact<EO> => ({
  _tag: 'WholeSlot',
  of: wrap(toNode(of)),
  relation,
})

/**
 * State an invariant term (e.g. `Ord.lte(Relation.count($, Profiles), 1)`) as a
 * fact for `Prove`. Caller-supplied evidence must be `'declared'` or `'trusted'`.
 */
export const assume = <Env>(
  term: Expr<Env, boolean | null>,
  evidence: AssumeEvidence,
  reason?: string,
): ProveFact<Env> => {
  if (evidence !== 'declared' && evidence !== 'trusted') {
    throw new Error(
      `[metakit] Prove.assume: evidence must be "declared" or "trusted", got ${JSON.stringify(evidence)}.`,
    )
  }
  return {
    _tag: 'Assumed',
    expr: term,
    evidence,
    ...(reason === undefined ? {} : { reason }),
  }
}

const matchFact = <Env, A>(
  fact: ProveFact<Env>,
  cases: {
    readonly WholeSlot: (fact: WholeSlotFact<Env>) => A
    readonly Assumed: (fact: AssumedTermFact<Env>) => A
  },
): A => Match.valueTags(fact, cases) as A

/** Snapshot a `ProveFact` once into a frozen immutable value so later caller mutations cannot alter it. */
export const snapshotFact = <Env>(fact: ProveFact<Env>): ProveFact<Env> =>
  matchFact<Env, ProveFact<Env>>(fact, {
    WholeSlot: f => {
      const of = f.of
      const relation = f.relation
      return Object.freeze({
        _tag: 'WholeSlot' as const,
        of: wrap<Env, object | null>(of.node),
        relation,
      })
    },
    Assumed: f => {
      const expr = f.expr
      const evidence = f.evidence
      const reason = f.reason
      if (evidence !== 'declared' && evidence !== 'trusted') {
        throw new Error(
          `[metakit] Prove.assume: evidence must be "declared" or "trusted", got ${JSON.stringify(evidence)}.`,
        )
      }
      return Object.freeze({
        _tag: 'Assumed' as const,
        expr: wrap<Env, boolean | null>(expr.node),
        evidence,
        ...(reason === undefined ? {} : { reason }),
      })
    },
  })

// state: process-local identity numbering for live Relation objects, matching `nodeKey.ts` so two relations with the same name never collide in Z3.
const relationIdentities = new WeakMap<object, number>()
let nextRelationId = 0 // state: monotonic counter for `relationIdentities`, read only within this process

const relationIdentityOf = (ref: object): number => {
  let id = relationIdentities.get(ref)
  if (id === undefined) {
    nextRelationId += 1
    id = nextRelationId
    relationIdentities.set(ref, id)
  }
  return id
}

/** Solver slot key for a `RowsOver.Related` target; distinguishes same-name typed relations. */
export const relatedSlotKey = (
  of: Node.Node,
  relation: string,
  ref?: object,
  id?: string,
): string => {
  const relPart =
    id !== undefined
      ? id
      : ref !== undefined
        ? `rel#${relationIdentityOf(ref)}`
        : `name:${relation}`
  return `${Node.key(of)}:${relPart}`
}

/** Solver slot key matching a `WholeSlotFact`. */
const wholeSlotKeyOf = (fact: WholeSlotFact<any>): string => {
  const { name } = fact.relation
  return isTypedRelation(fact.relation)
    ? relatedSlotKey(fact.of.node, name, fact.relation)
    : relatedSlotKey(fact.of.node, name)
}

/** Prefix every environment read inside `fact` with `under`. */
export const prefixFact = (fact: ProveFact<any>, under: ReadonlyArray<string>): ProveFact<any> =>
  matchFact<any, ProveFact<any>>(fact, {
    WholeSlot: f => ({ ...f, of: wrap(Node.prefix(f.of.node, under)) }),
    Assumed: f => ({ ...f, expr: wrap(Node.prefix(f.expr.node, under)) }),
  })

/** Rewrite the expression inside `fact` through `frontExpr`. */
export const frontFact = (
  fact: ProveFact<any>,
  frontExpr: (expr: Expr<any, any>) => Expr<any, any>,
): ProveFact<any> =>
  matchFact<any, ProveFact<any>>(fact, {
    WholeSlot: f => ({ ...f, of: frontExpr(f.of) }),
    Assumed: f => ({ ...f, expr: frontExpr(f.expr) }),
  })

const formatFact = (fact: ProveFact<any>): Verdict.AssumedFact =>
  matchFact<any, Verdict.AssumedFact>(fact, {
    WholeSlot: f => ({
      kind: 'whole-slot',
      detail: `whole(${show(f.of)}, ${f.relation.name})`,
    }),
    Assumed: f => ({
      kind: f.evidence,
      detail: f.reason === undefined ? show(f.expr) : `${f.reason}: ${show(f.expr)}`,
    }),
  })

/** Split `facts` into Z3 whole-slot keys, assumed term nodes, and verdict assumption records. */
export const partitionFacts = (
  facts: ReadonlyArray<ProveFact<any>> | undefined,
): {
  readonly wholeSlots: ReadonlyArray<string>
  readonly assumedNodes: ReadonlyArray<Node.Node>
  readonly assumptions: ReadonlyArray<Verdict.AssumedFact>
} => {
  if (facts === undefined || facts.length === 0) {
    return { wholeSlots: [], assumedNodes: [], assumptions: [] }
  }
  const wholeSlots: Array<string> = []
  const assumedNodes: Array<Node.Node> = []
  const assumptions: Array<Verdict.AssumedFact> = []
  for (const fact of facts) {
    assumptions.push(formatFact(fact))
    matchFact(fact, {
      WholeSlot: f => {
        wholeSlots.push(wholeSlotKeyOf(f))
      },
      Assumed: f => {
        assumedNodes.push(f.expr.node)
      },
    })
  }
  return { wholeSlots, assumedNodes, assumptions }
}

/**
 * Canonical cache-key entries for `facts` in `EvidenceStore`.
 * Empty when no facts are supplied; fails if any fact cannot be hashed so
 * unhashable facts are never cached or reused.
 */
export const factAssumptionsKey = (
  facts: ReadonlyArray<ProveFact<any>> | undefined,
): Effect.Effect<Readonly<Record<string, string | number | boolean>>, unknown> => {
  if (facts === undefined || facts.length === 0) return Effect.succeed({})
  return Effect.gen(function* () {
    const entries: Array<string> = []
    for (const fact of facts) {
      const entry = yield* matchFact(fact, {
        WholeSlot: f =>
          Effect.gen(function* () {
            const { name } = f.relation
            const ofHash = yield* fingerprint(f.of)
            const relHash = isTypedRelation(f.relation)
              ? yield* relationFingerprint(f.relation)
              : `legacy:${name}`
            return `whole:${ofHash}:${relHash}`
          }),
        Assumed: f =>
          Effect.gen(function* () {
            const exprHash = yield* fingerprint(f.expr)
            return `assumed:${f.evidence}:${exprHash}:${f.reason ?? ''}`
          }),
      })
      entries.push(entry)
    }
    entries.sort()
    return { facts: JSON.stringify(entries) }
  })
}
