import { Effect, Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Kit from '../src/kit.js'
import * as Num from '../src/ops/num.js'
import * as Ord from '../src/ops/ord.js'
import * as Tooling from '../src/tooling.js'
import * as Transition from '../src/transition.js'

const Account = Schema.Struct({ balance: Schema.Int })
const Amount = Schema.Struct({ amount: Schema.Int })

const withdraw = Transition.contract({ state: Account, input: Amount }).requires(
  ({ state, input }) => Ord.lte(input.amount, state.balance),
)
const withdrawImpl = withdraw.implement({
  apply: ({ state, input }) => [Transition.add(state.balance, Num.neg(input.amount))],
})
const Defs = Kit.refs('Account', { withdraw, withdrawImpl })
const entries = [
  Tooling.Definition.transitionContract(Defs.withdraw),
  Tooling.Definition.transition(Defs.withdrawImpl, { implements: Defs.withdraw }),
]

const S = Tooling.ClaimStatus
const refuted = S.Refuted({ witness: Option.none(), reproducer: Option.none(), violated: ['x'] })
const proven = S.Proven({ tier: 'z3', solver: Option.none(), reused: false, assumptions: [] })
const passed = S.Tested({ histories: ['h'], seeds: [], passed: true, detail: Option.none() })
const failed = S.Tested({ histories: ['h'], seeds: [], passed: false, detail: Option.none() })
const trusted = S.Trusted({ by: 'Opaque', reason: 'r' })
const unknown = S.Unknown({
  reason: 'timeout',
  obligation: Option.none(),
  allowedReason: Option.none(),
})
const allowed = S.Unknown({
  reason: 'undischarged-walk-obligation',
  obligation: Option.none(),
  allowedReason: Option.some('walk-obligation'),
})

/** The one status `contract:implements` is reported with, given `evidence` for it. */
const combined = async (
  evidence: ReadonlyArray<Tooling.ClaimStatus>,
): Promise<Tooling.ClaimStatus> => {
  const index = await Effect.runPromise(Tooling.makeIndex(entries))
  const report = await Effect.runPromise(
    index.obligations({
      evidence: evidence.map(status => ({
        id: Defs.withdraw.address,
        kind: 'transition-spec' as const,
        claim: 'contract:implements',
        status,
        origin: Option.none(),
      })),
    }),
  )
  const claims = report.claims.filter(c => c.claim === 'contract:implements')
  expect(claims).toHaveLength(1)
  return claims[0]!.status
}

// Each row: the evidence for one claim, and the status it combines to in either order.
const cases: ReadonlyArray<
  readonly [string, ReadonlyArray<Tooling.ClaimStatus>, Tooling.ClaimStatus]
> = [
  ['a refutation beats a proof', [refuted, proven], refuted],
  ['a refutation beats a passed test', [refuted, passed], refuted],
  ['a refutation beats a failed test', [refuted, failed], refuted],
  ['a failed test beats a proof', [failed, proven], failed],
  ['a failed test beats a passed one', [failed, passed], failed],
  ['a proof beats a passed test', [proven, passed], proven],
  ['a passed test beats a trust', [passed, trusted], passed],
  ['a trust beats an unknown', [trusted, unknown], trusted],
  ['an unknown a run may not leave open beats one it may', [unknown, allowed], unknown],
  ["a run's unknown replaces the static not-yet-verified one", [unknown], unknown],
]

describe('Tooling.obligations: evidence for one claim combines independent of order (#854)', () => {
  it.each(cases)('%s', async (_name, evidence, expected) => {
    expect(await combined(evidence)).toBe(expected)
    expect(await combined([...evidence].reverse())).toBe(expected)
  })
})
