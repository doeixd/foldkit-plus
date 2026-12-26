import { Effect, Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Kit from '../src/kit.js'
import * as Eq from '../src/ops/eq.js'
import * as Num from '../src/ops/num.js'
import * as Ord from '../src/ops/ord.js'
import * as Operation from '../src/operation.js'
import * as Tooling from '../src/tooling.js'
import { conjoinClaimStatus } from '../src/toolingObligations.js'
import { verify } from '../src/toolingVerify.js'
import * as Transition from '../src/transition.js'

const Account = Schema.Struct({ balance: Schema.Int })
const Amount = Schema.Struct({ amount: Schema.Int.check(Schema.isGreaterThan(0)) })
const withdraw = Transition.contract({ state: Account, input: Amount })
  .requires(({ state, input }) => Ord.gte(state.balance, input.amount))
  .ensures(({ state, input, next }) => Eq.is(next.balance, Num.sub(state.balance, input.amount)))

// The prover settles this one.
const proved = withdraw.implement({
  apply: ({ state, input }) => [Transition.add(state.balance, Num.neg(input.amount))],
})
// It calls an operation of the program's own, of which the prover knows no value: Unknown.
const same = Operation.define({ id: 'test.same', args: [Schema.Int], returns: Schema.Int })
const open = Transition.make({
  state: Account,
  input: Amount,
  when: ({ state, input }) => Ord.gte(state.balance, input.amount),
  apply: ({ state, input }) => [Transition.add(state.balance, Num.neg(same(input.amount)))],
})

/** The overall `contract:implements` status `verify` reports, given the index's entries. */
const overall = async (
  entries: ReadonlyArray<Tooling.DefinitionEntry>,
): Promise<Tooling.ClaimStatus> => {
  const index = await Effect.runPromise(Tooling.makeIndex(entries))
  const report = await Effect.runPromise(verify(index, { strict: false }))
  return report.claims.find(c => c.claim === 'contract:implements')!.status
}

describe('verify: a contract with several implementations is as proved as its weakest', () => {
  // Implementations are visited in id order, so swapping the names swaps the order.
  it('a proved and an open implementation give Unknown, in either id order', async () => {
    const A = Kit.refs('Bank', { withdraw, a: proved, b: open })
    const B = Kit.refs('Bank', { withdraw, a: open, b: proved })
    for (const Defs of [A, B]) {
      const status = await overall([
        Tooling.Definition.transitionContract(Defs.withdraw),
        Tooling.Definition.transition(Defs.a, { implements: Defs.withdraw }),
        Tooling.Definition.transition(Defs.b, { implements: Defs.withdraw }),
      ])
      expect(status._tag).toBe('Unknown')
    }
  })
})

const S = Tooling.ClaimStatus
const refuted = S.Refuted({ witness: Option.none(), reproducer: Option.none(), violated: [] })
const proven = S.Proven({ tier: 'z3', solver: Option.none(), reused: false, assumptions: [] })
const passed = S.Tested({ histories: ['h'], seeds: [], passed: true, detail: Option.none() })
const failed = S.Tested({ histories: ['h'], seeds: [], passed: false, detail: Option.none() })
const trusted = S.Trusted({ by: 'Opaque', reason: 'r' })
const unimplemented = S.Unimplemented({ detail: 'd' })
const unknown = S.Unknown({ reason: 'r', obligation: Option.none(), allowedReason: Option.none() })
const allowed = S.Unknown({
  reason: 'r',
  obligation: Option.none(),
  allowedReason: Option.some('walk-obligation'),
})

// Each row: two parts, and the status of the whole in either order.
const parts: ReadonlyArray<
  readonly [string, Tooling.ClaimStatus, Tooling.ClaimStatus, Tooling.ClaimStatus]
> = [
  ['a refutation beats an unknown', refuted, unknown, refuted],
  ['a failed test beats no body', failed, unimplemented, failed],
  ['no body beats an unknown', unimplemented, unknown, unimplemented],
  ['an unknown that may not stay open beats an allowed one', unknown, allowed, unknown],
  ['an allowed unknown beats a trust', allowed, trusted, allowed],
  ['a trust beats a passed test', trusted, passed, trusted],
  ['a passed test beats a proof', passed, proven, passed],
]

describe('conjoinClaimStatus: the whole stands where its weakest part does', () => {
  it.each(parts)('%s', (_name, left, right, expected) => {
    expect(conjoinClaimStatus(left, right)).toBe(expected)
    expect(conjoinClaimStatus(right, left)).toBe(expected)
  })
})
