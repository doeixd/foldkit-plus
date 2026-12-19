/**
 * W5 step 6 (#597, 2026-11-23): in the vendor fixture, an operation declared
 * commutative and bound to an implementation that is not. Evidence is of one
 * bound implementation: the honest one's evidence authorizes the law-driven
 * answer, and does not carry over to the dishonest one.
 */
import { Option, Result } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Transition, Verdict } from '@doeixd/metakit'
import * as Conformance from '@doeixd/metakit/conformance'
import * as Pairs from '@doeixd/metakit/pairs'
import { Absorb, honest, merge, weighted } from '../src/vendor/index.js'

const evidenceOf = (table: typeof honest) => Conformance.checkOperation(merge, table).evidence
const verified = Expr.RewritePolicy.verified(evidenceOf(honest))

/** Whether `verdict` is `Unknown`, owing a walk of the pair. */
const owesWalk = (verdict: Verdict.Verdict<never>): boolean =>
  Verdict.isUnknown(verdict) && Option.exists(verdict.obligation, o => o.kind === 'walk')

/** The meter's `used` after absorbing `first` then `second`, under `table`. */
const after = (table: typeof honest, used: number, first: number, second: number) => {
  const options = { foreign: table }
  const once = Transition.run(
    Absorb,
    { used, limit: 1_000_000 },
    { amount: first },
    undefined,
    options,
  )
  const twice = Result.flatMap(once, next =>
    Transition.run(Absorb, next, { amount: second }, undefined, options),
  )
  return Result.isSuccess(twice) ? twice.success.used : undefined
}

describe('a commutative claim and an implementation that does not keep it', () => {
  it('has conformance confirm the honest implementation and find the counterexample in the other', () => {
    const [good, bad] = [
      Conformance.checkOperation(merge, honest),
      Conformance.checkOperation(merge, weighted),
    ]
    expect(good.ok).toBe(true)
    expect(good.failures).toEqual([])
    expect(bad.ok).toBe(false)
    expect(bad.failures.join('\n')).toContain(
      'quota.merge@1 claims commutative, and it does not hold: quota.merge(0, 1) is 1, not 2',
    )
  })

  it('issues commutative and associative evidence for the honest implementation and none for the other', () => {
    const claims = (table: typeof honest) =>
      new Set(evidenceOf(table).flatMap(ev => [...ev.claims]))
    expect(claims(honest)).toEqual(new Set(['commutative', 'associative', 'total']))
    expect(claims(weighted).has('commutative')).toBe(false)
    expect(claims(weighted).has('associative')).toBe(false)
  })

  it('applies the law with evidence for the bound implementation: the pair commutes', () => {
    const options = { foreign: honest, rewritePolicy: verified }
    expect(Verdict.isTrue(Pairs.commutes(Absorb, Absorb, options))).toBe(true)
  })

  it('blocks the law with the other implementation bound, whether the evidence is its own (none) or the honest one', () => {
    for (const rewritePolicy of [Expr.RewritePolicy.verified(evidenceOf(weighted)), verified]) {
      const options = { foreign: weighted, rewritePolicy }
      expect(owesWalk(Pairs.commutes(Absorb, Absorb, options))).toBe(true)
    }
  })

  it('applies no claim without a policy, whichever implementation is bound', () => {
    expect(owesWalk(Pairs.commutes(Absorb, Absorb, { foreign: honest }))).toBe(true)
    expect(owesWalk(Pairs.commutes(Absorb, Absorb, { foreign: weighted }))).toBe(true)
  })

  it('matters in fact: the two orders agree under one implementation and part under the other', () => {
    expect(after(honest, 3, 10, 20)).toBe(after(honest, 3, 20, 10))
    expect(after(weighted, 3, 10, 20)).not.toBe(after(weighted, 3, 20, 10))
  })

  it('is wrong only under `trusted`, which names the assumption and answers True for the bad one', () => {
    const options = { foreign: weighted, rewritePolicy: Expr.RewritePolicy.trusted }
    expect(Verdict.isTrue(Pairs.commutes(Absorb, Absorb, options))).toBe(true)
  })
})
