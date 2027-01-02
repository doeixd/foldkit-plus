/**
 * The checker's `Unknown` for a guard that calls a custom operation names it
 * (#720): such a call is a term the checker knows nothing of, so a bound the
 * guard puts through it does not reach the goal, and the reason says so as
 * the prover's does. An operation whose `monotone` claim the reader's policy
 * lets the checker read is not named; a verdict that is not `Unknown` is kept.
 * `pnpm mutate packages/metakit/test/abstract-720-unread-guard-call.mutations.ts`.
 */
import { Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Expr, Num, Ord, Transition, Verdict } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Operation from '@doeixd/metakit/operation'

const Units = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1000 }))
const Item = Schema.Struct({ onHand: Units, reserved: Units }).pipe(
  Expr.refine($ => Num.lte($.reserved, $.onHand), { message: 'reserved exceeds on hand' }),
)
const Input = Schema.Struct({ qty: Units })

const unclaimed = Operation.define({
  id: 'check720.round',
  version: 1,
  args: [Units],
  returns: Units,
})
const monotone = Operation.define({
  id: 'check720.grow',
  version: 1,
  args: [Units],
  returns: Units,
  claims: { monotone: ['up'] },
})

/** Reserve `qty` where the guard bounds it only through `op`. */
const reserveThrough = (op: typeof unclaimed | typeof monotone) =>
  Transition.make({
    state: Item,
    input: Input,
    when: ({ state, input }) => Ord.lte(op(input.qty), Num.sub(state.onHand, state.reserved)),
    apply: ({ state, input }) => [Transition.add(state.reserved, input.qty)],
  })

const reasonOf = (verdict: Verdict.Verdict<Readonly<Record<string, unknown>>>): string =>
  Verdict.isUnknown(verdict) ? verdict.reason : ''

describe('the checker names a custom operation its guard calls (#720)', () => {
  it('names the operation in an Unknown, after the reason it had', () => {
    const reason = reasonOf(Abstract.checkTransition(Item, reserveThrough(unclaimed)))
    expect(reason).toBe(
      'intervals overlap; the guard calls the custom operation "check720.round@1", which the checker reads as a term it knows nothing of',
    )
  })

  it('names one a reduction combines by, as it names one the guard calls', () => {
    const joined = Operation.define({
      id: 'check720.join',
      version: 1,
      args: [Schema.Int, Schema.Int],
      returns: Schema.Int,
      claims: { commutative: true, associative: true, identity: { value: 0, side: 'both' } },
    })
    const Order = Schema.Struct({ qty: Units, lines: Schema.Array(Schema.Int) })
    const reserve = Transition.make({
      state: Item,
      input: Order,
      when: ({ input }) =>
        Ord.lte(
          Arr.reduce(input.lines, joined, line => line),
          5,
        ),
      apply: ({ state, input }) => [Transition.add(state.reserved, input.qty)],
    })
    expect(reasonOf(Abstract.checkTransition(Item, reserve))).toContain('"check720.join@1"')
  })

  it('names none where the guard calls none', () => {
    const plain = Transition.make({
      state: Item,
      input: Input,
      when: ({ state, input }) => Ord.lte(Num.add(input.qty, 0), Num.add(state.onHand, 1)),
      apply: ({ state, input }) => [Transition.add(state.reserved, input.qty)],
    })
    const verdict = Abstract.checkTransition(Item, plain)
    expect(Verdict.isUnknown(verdict)).toBe(true)
    expect(reasonOf(verdict)).not.toContain('the guard calls')
  })

  it('names none whose monotone claim the policy lets the checker read', () => {
    const reason = reasonOf(
      Abstract.checkTransition(Item, reserveThrough(monotone), {
        rewritePolicy: Expr.RewritePolicy.trusted,
      }),
    )
    expect(reason).not.toContain('check720.grow@1')
    expect(reasonOf(Abstract.checkTransition(Item, reserveThrough(monotone)))).toContain(
      '"check720.grow@1"',
    )
  })

  it('keeps a verdict that is not Unknown', () => {
    const bounded = Transition.make({
      state: Item,
      input: Input,
      when: ({ input }) => Ord.lte(unclaimed(input.qty), 5),
      apply: ({ state }) => [Transition.set(state.reserved, 0)],
    })
    expect(Verdict.isTrue(Abstract.checkTransition(Item, bounded))).toBe(true)
  })
})
