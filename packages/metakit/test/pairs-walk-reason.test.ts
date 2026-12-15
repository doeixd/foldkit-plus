/**
 * `Pairs.commutes` and `Pairs.idempotent` give distinct, actionable walk
 * reasons naming the operation, the claim, why it was not applied (no policy,
 * no binding, no evidence, different operation, different definition,
 * different implementation, missing claim, insufficient assurance), and the
 * fix.
 */
import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Transition as T, Verdict } from '@doeixd/metakit'
import { attestClaims } from '@doeixd/metakit/build'
import * as Operation from '@doeixd/metakit/operation'
import * as Pairs from '@doeixd/metakit/pairs'

const state = Schema.Struct({ used: Schema.Int })
const input = Schema.Struct({ amount: Schema.Int })

const defineOp = (
  id: string,
  claims: Operation.Claims<readonly [typeof Schema.Int, typeof Schema.Int], typeof Schema.Int>,
) =>
  Operation.define({ id, version: 1, args: [Schema.Int, Schema.Int], returns: Schema.Int, claims })

const merge = defineOp('quota.merge', {
  commutative: true,
  associative: true,
  idempotent: true,
  total: true,
})
const otherOp = defineOp('quota.floor', {
  commutative: true,
  associative: true,
  idempotent: true,
  total: true,
})

const honest = Operation.implementations(
  'honest',
  Operation.implement(merge, (a, b) => Math.max(a, b)),
)
const weighted = Operation.implementations(
  'weighted',
  Operation.implement(merge, (a, b) => a + b * 2),
)
const otherTable = Operation.implementations(
  'other',
  Operation.implement(otherOp, (a, b) => Math.min(a, b)),
)

const evidenceForHonest = Option.getOrThrow(
  attestClaims(merge.descriptor, honest, {
    commutative: [[2, 1]],
    associative: [[[1, 2], 3]],
    idempotent: [[2, 2]],
    total: [[1, 2]],
  }).evidence,
)
const evidenceForOtherOp = Option.getOrThrow(
  attestClaims(otherOp.descriptor, otherTable, {
    commutative: [[2, 1]],
    associative: [[[1, 2], 3]],
    idempotent: [[2, 2]],
    total: [[1, 2]],
  }).evidence,
)
const evidenceOnlyAssociative = Option.getOrThrow(
  attestClaims(merge.descriptor, honest, {
    associative: [[[1, 2], 3]],
  }).evidence,
)

const absorb = T.make({
  state,
  input,
  apply: ({ state, input }) => [T.combine(state.used, merge, input.amount)],
})

const commuteReason = (options?: Expr.ReaderOptions): string => {
  const verdict = Pairs.commutes(absorb, absorb, options)
  if (!Verdict.isUnknown(verdict)) throw new Error('expected Unknown verdict')
  return verdict.reason
}

const idempotentReason = (options?: Expr.ReaderOptions): string => {
  const verdict = Pairs.idempotent(absorb, options)
  if (!Verdict.isUnknown(verdict)) throw new Error('expected Unknown verdict')
  return verdict.reason
}

describe('Pairs.commutes walk reasons for foreign operation claims', () => {
  it('names operation, claim, cause and fix when no rewrite policy is provided', () => {
    const reason = commuteReason({ foreign: honest })
    expect(reason).toContain('quota.merge@1')
    expect(reason).toContain('"commutative"')
    expect(reason).toContain('no rewrite policy')
    expect(reason).toContain('Expr.RewritePolicy.verified')
  })

  it('names operation, claim, cause and fix when no implementation is bound', () => {
    const reason = commuteReason({
      rewritePolicy: Expr.RewritePolicy.verified([evidenceForHonest]),
    })
    expect(reason).toContain('quota.merge@1')
    expect(reason).toContain('"commutative"')
    expect(reason).toContain('no implementation')
    expect(reason).toContain('foreign')
  })

  it('names operation, claim, cause and fix when the policy holds empty evidence', () => {
    const reason = commuteReason({
      foreign: honest,
      rewritePolicy: Expr.RewritePolicy.verified([]),
    })
    expect(reason).toContain('quota.merge@1')
    expect(reason).toContain('"commutative"')
    expect(reason).toContain('no evidence')
    expect(reason).not.toContain('different operation')
    expect(reason).toContain('Conformance.checkOperation')
  })

  it('distinguishes evidence bound to a different operation and names that operation', () => {
    const reason = commuteReason({
      foreign: honest,
      rewritePolicy: Expr.RewritePolicy.verified([evidenceForOtherOp]),
    })
    expect(reason).toContain('quota.merge@1')
    expect(reason).toContain('"commutative"')
    expect(reason).toContain('different operation')
    expect(reason).toContain('quota.floor@1')
    expect(reason).toContain('Conformance.checkOperation')
  })

  it('distinguishes evidence bound to another definition with the same name', () => {
    const twin = defineOp('quota.merge', {
      commutative: true,
      associative: true,
      idempotent: true,
      total: true,
    })
    const twinAbsorb = T.make({
      state,
      input,
      apply: ({ state, input }) => [T.combine(state.used, twin, input.amount)],
    })
    const verdict = Pairs.commutes(twinAbsorb, twinAbsorb, {
      foreign: honest,
      rewritePolicy: Expr.RewritePolicy.verified([evidenceForHonest]),
    })
    if (!Verdict.isUnknown(verdict)) throw new Error('expected Unknown verdict')
    expect(verdict.reason).toContain('quota.merge@1')
    expect(verdict.reason).toContain('"commutative"')
    expect(verdict.reason).toContain('this definition')
    expect(verdict.reason).toContain('Conformance.checkOperation')
  })

  it('distinguishes evidence bound to a different implementation of the same operation', () => {
    const reason = commuteReason({
      foreign: weighted,
      rewritePolicy: Expr.RewritePolicy.verified([evidenceForHonest]),
    })
    expect(reason).toContain('quota.merge@1')
    expect(reason).toContain('"commutative"')
    expect(reason).toContain('different implementation')
    expect(reason).toContain('Conformance.checkOperation')
  })

  it('distinguishes evidence missing a required claim and names what is attested', () => {
    const reason = commuteReason({
      foreign: honest,
      rewritePolicy: Expr.RewritePolicy.verified([evidenceOnlyAssociative]),
    })
    expect(reason).toContain('quota.merge@1')
    expect(reason).toContain('"commutative"')
    expect(reason).toContain('does not attest')
    expect(reason).toContain('attested: associative')
    expect(reason).toContain('Conformance.checkOperation')
    expect(reason).not.toContain('"associative" claim')
  })

  it('distinguishes evidence with assurance below minAssurance', () => {
    const reason = commuteReason({
      foreign: honest,
      rewritePolicy: Expr.RewritePolicy.verified([evidenceForHonest], { minAssurance: 'proven' }),
    })
    expect(reason).toContain('quota.merge@1')
    expect(reason).toContain('"commutative"')
    expect(reason).toContain('assurance "tested"')
    expect(reason).toContain('"proven"')
    expect(reason).toContain('minAssurance')
  })

  it('handles a custom rewrite policy that rejects the claim', () => {
    const custom: Expr.ForeignRewritePolicy = {
      applies: () => false,
      rewrite: () => Option.none(),
      callCannotRefuse: () => false,
    }
    const reason = commuteReason({ foreign: honest, rewritePolicy: custom })
    expect(reason).toContain('quota.merge@1')
    expect(reason).toContain('"commutative"')
    expect(reason).toContain('did not apply')
    expect(reason).toContain('Conformance.checkOperation')
  })

  it('gives a distinct reason for every failure mode', () => {
    const reasons = new Set([
      commuteReason({ foreign: honest }),
      commuteReason({ rewritePolicy: Expr.RewritePolicy.verified([evidenceForHonest]) }),
      commuteReason({ foreign: honest, rewritePolicy: Expr.RewritePolicy.verified([]) }),
      commuteReason({
        foreign: honest,
        rewritePolicy: Expr.RewritePolicy.verified([evidenceForOtherOp]),
      }),
      commuteReason({
        foreign: weighted,
        rewritePolicy: Expr.RewritePolicy.verified([evidenceForHonest]),
      }),
      commuteReason({
        foreign: honest,
        rewritePolicy: Expr.RewritePolicy.verified([evidenceOnlyAssociative]),
      }),
    ])
    expect(reasons.size).toBe(6)
  })
})

describe('Pairs.idempotent walk reasons for foreign operation claims', () => {
  it('names operation, claim, cause and fix when no policy is provided', () => {
    const reason = idempotentReason({ foreign: honest })
    expect(reason).toContain('quota.merge@1')
    expect(reason).toContain('"idempotent"')
    expect(reason).toContain('no rewrite policy')
    expect(reason).toContain('Expr.RewritePolicy.verified')
  })

  it('distinguishes evidence bound to a different operation', () => {
    const reason = idempotentReason({
      foreign: honest,
      rewritePolicy: Expr.RewritePolicy.verified([evidenceForOtherOp]),
    })
    expect(reason).toContain('quota.merge@1')
    expect(reason).toContain('"idempotent"')
    expect(reason).toContain('different operation')
    expect(reason).toContain('quota.floor@1')
    expect(reason).toContain('Conformance.checkOperation')
  })

  it('distinguishes evidence bound to a different implementation', () => {
    const reason = idempotentReason({
      foreign: weighted,
      rewritePolicy: Expr.RewritePolicy.verified([evidenceForHonest]),
    })
    expect(reason).toContain('quota.merge@1')
    expect(reason).toContain('"idempotent"')
    expect(reason).toContain('different implementation')
    expect(reason).toContain('Conformance.checkOperation')
  })

  it('distinguishes evidence missing the idempotent claim', () => {
    const reason = idempotentReason({
      foreign: honest,
      rewritePolicy: Expr.RewritePolicy.verified([evidenceOnlyAssociative]),
    })
    expect(reason).toContain('quota.merge@1')
    expect(reason).toContain('"idempotent"')
    expect(reason).toContain('does not attest')
    expect(reason).toContain('attested: associative')
    expect(reason).toContain('Conformance.checkOperation')
  })

  it('names an undeclared idempotent claim and the fix', () => {
    const nonIdem = defineOp('quota.add', { commutative: true, associative: true })
    const step = T.make({
      state,
      input,
      apply: ({ state, input }) => [T.combine(state.used, nonIdem, input.amount)],
    })
    const verdict = Pairs.idempotent(step, { rewritePolicy: Expr.RewritePolicy.trusted })
    if (!Verdict.isUnknown(verdict)) throw new Error('expected Unknown verdict')
    expect(verdict.reason).toContain('quota.add@1')
    expect(verdict.reason).toContain('"idempotent"')
    expect(verdict.reason).toContain('does not declare')
    expect(verdict.reason).toContain('Conformance.checkOperation')
  })
})
