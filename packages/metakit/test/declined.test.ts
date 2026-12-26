/**
 * Row 80's ceilings, as amended for K35: a decline of no named kind breaks a
 * sweep whatever its ceilings, a kind past its ceiling breaks it, and a kind
 * below its ceiling breaks it too, so a ceiling only comes down, unless the
 * solver's pick may have moved the count, or its clock by as much, on this run.
 */
import { describe, expect, it } from 'vitest'
import { Option } from 'effect'
import { Verdict } from '@doeixd/metakit'
import { declined, type Ceilings } from './support/declined.js'

const named = (kind: Verdict.Obligation['kind']) =>
  Verdict.Unknown(`left as ${kind}`, Option.some({ kind, detail: kind }))
const seen = (...verdicts: ReadonlyArray<Verdict.Verdict<unknown>>) => {
  const declines = declined()
  verdicts.forEach((verdict, n) => declines.saw(verdict, `goal ${n}`))
  return declines
}

describe('declined', () => {
  it('breaks on a decline of no named kind, whatever the ceilings', () => {
    const declines = seen(named('imprecise'), Verdict.Unknown('who knows'))
    expect(declines.against({ imprecise: [1, 'overlap'] })).toEqual([
      'a decline of no named kind (who knows): goal 1',
    ])
  })

  it('counts no answer that decides', () => {
    const declines = seen(Verdict.True(), Verdict.False(), named('refused'))
    expect(declines.counts()).toEqual({ refused: 1 })
    expect(declines.against({ refused: [1, 'NaN'] })).toEqual([])
  })

  it('breaks on a kind past its ceiling, a kind left out holding none', () => {
    const declines = seen(named('imprecise'), named('imprecise'), named('unsupported'))
    const [imprecise, unsupported] = declines.against({ imprecise: [1, 'overlap'] })
    expect(imprecise).toMatch(
      /^imprecise: 2 > 1 \(overlap\); the first: left as imprecise\ngoal 0$/,
    )
    expect(unsupported).toMatch(/^unsupported: 1 > 0 \(none expected\)/)
  })

  it('breaks on a kind below its ceiling, which must come down', () => {
    const ceilings: Ceilings = { imprecise: [3, 'overlap'], refused: [1, 'NaN'] }
    expect(seen(named('imprecise')).against(ceilings)).toEqual([
      'imprecise: 1 < 3: lower the ceiling to 1',
      'refused: 0 < 1: lower the ceiling to 0',
    ])
  })

  it("holds from above only a kind the solver's pick moves", () => {
    const ceilings: Ceilings = { unreplayed: [3, 'no replay'], opaque: [1, 'opaque'] }
    expect(seen(named('unreplayed')).against(ceilings)).toEqual([])
  })

  it('counts no time spent, and lets an ask that ran out of time hide one decline and no more', () => {
    const declines = seen(named('budget'), named('budget'), named('imprecise'))
    expect(declines.counts()).toEqual({ imprecise: 1, budget: 2 })
    expect(declines.against({ imprecise: [3, 'overlap'] })).toEqual([])
    expect(declines.against({ imprecise: [4, 'overlap'] })).toEqual([
      'imprecise: 3 < 4: lower the ceiling to 3',
    ])
  })
})
