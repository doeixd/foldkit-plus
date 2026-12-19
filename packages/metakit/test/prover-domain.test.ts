/**
 * The domain of a prover's answer (`domainOf`): the values a Schema admits
 * that are plain data in their declared form. A boundary state outside it is
 * one evaluation refuses by name, so no `True` is claimed of a value
 * evaluation would answer of: each such state of the provers' boundary
 * families is checked here against the predicates its family draws, but
 * those the whole check refuses and evaluation still answers of, each listed
 * with why.
 */
import { Result } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Path } from '@doeixd/metakit'
import { show } from './support/holdLaw.js'
import { seeded } from './support/holdLawCases.js'
import { boundaryFamilies } from './support/proverBoundaryCases.js'

/** States outside the domain that evaluation answers of without refusing, each to be filed. */
const answeredAnyway: ReadonlyArray<{
  readonly family: string
  readonly state: RegExp
  readonly why: string
}> = [
  {
    family: 'optionExtraKey',
    state: /"o":\{"Option":"Some","value":1,"extra"/,
    why: "an Effect Some with an extra own key at an `Option` place: the whole check refuses it (`loweredCopy`'s Option copy takes `value` alone), evaluation reads its value",
  },
]

describe('the domain of an answer', () => {
  it('holds the boundary states outside it that evaluation refuses by name', () => {
    const found = new Set<(typeof answeredAnyway)[number]>()
    let refused = 0
    for (const family of boundaryFamilies(seeded(1))) {
      family()(c => {
        const p = Path.from(c.schema)
        for (const { state } of c.outside) {
          const reasons = c.atoms.flatMap(atom => {
            const answer = Expr.evalResult(atom(p), state)
            return Result.isFailure(answer) ? [answer.failure.reason] : []
          })
          if (reasons.includes('unsupported')) {
            refused++
            continue
          }
          const known = answeredAnyway.find(
            each => each.family === c.family && each.state.test(show(state)),
          )
          expect(
            known,
            `${c.family}: ${show(state)} is outside the domain and answered`,
          ).toBeDefined()
          if (known !== undefined) found.add(known)
        }
      })
    }
    expect(refused).toBeGreaterThan(0)
    expect(
      answeredAnyway.filter(each => !found.has(each)),
      'a state no longer answered outside the domain: drop its entry',
    ).toEqual([])
  })
})
