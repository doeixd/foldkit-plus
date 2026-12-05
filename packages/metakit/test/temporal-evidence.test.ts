import { describe, expect, it } from 'vitest'
import * as Temporal from '@doeixd/metakit/temporal'

const owed = Temporal.obligation({
  name: 'keeps',
  shows: 'the counter never drops below zero',
  over: ['Add', 'Take'],
})
const scope = { owner: 'counter', where: 'test' }

const broken: Temporal.Discharge<'keeps'> = {
  obligation: 'keeps',
  result: Temporal.WalkResult.Broken({
    seed: 2,
    interleaving: ['Take', 'Add'],
    minimal: ['Take'],
    reason: 'below zero',
  }),
}
const held: Temporal.Discharge<'keeps'> = {
  obligation: 'keeps',
  result: Temporal.WalkResult.Held({ seed: 1, runs: 200 }),
}

const settled = (walks: ReadonlyArray<Temporal.Discharge<'keeps'>>): Temporal.ObligationReport =>
  Temporal.report(Temporal.evidence(scope, { owed: [owed], discharges: walks }))

describe('evidence for one declaration is aggregated, not taken from the last walk', () => {
  it('keeps a broken walk visible whichever order the walks were recorded', () => {
    for (const walks of [
      [broken, held],
      [held, broken],
    ]) {
      const report = settled(walks)
      expect(report.ok).toBe(false)
      expect(report.open.map(open => open.obligation.name)).toEqual(['keeps'])
      expect(report.open[0]!.why).toContain('broke at seed 2')
      expect(report.discharged).toEqual([])
    }
  })

  it('discharges on a passing sample alone', () => {
    expect(settled([held]).ok).toBe(true)
  })

  it('treats an exploratory answer as closing even when it broke', () => {
    const answered = { ...broken, answer: 'order-matters' as const }
    expect(settled([answered, held]).ok).toBe(true)
  })

  it('undischarged keeps the obligation whichever order, and clears it on a passing sample', () => {
    for (const walks of [
      [broken, held],
      [held, broken],
    ]) {
      expect(Temporal.undischarged([owed], walks)).toEqual([owed])
    }
    expect(Temporal.undischarged([owed], [held])).toEqual([])
  })
})

describe('a report reads only the evidence it is given', () => {
  const other = Temporal.evidence({ owner: 'other', where: 'other.ts:1' }, { owed: [owed] })
  const mine = Temporal.evidence(scope, { owed: [owed], discharges: [held] })

  it('is ok for a discharged owner whatever another owner left open before it', () => {
    expect(Temporal.report(other).ok).toBe(false)
    expect(Temporal.report(mine)).toMatchObject({ ok: true, open: [] })
    expect(Temporal.report(mine).discharged).toHaveLength(1)
  })

  it('reads two owners of one name as two obligations, in either order', () => {
    for (const evidence of [
      [mine, other],
      [other, mine],
    ]) {
      const report = Temporal.report(...evidence)
      expect(report.open.map(({ owner }) => owner)).toEqual(['other'])
      expect(report.discharged.map(({ owner }) => owner)).toEqual(['counter'])
    }
  })

  it('refuses one owner and name given twice, naming both places', () => {
    const again = Temporal.evidence({ ...scope, where: 'elsewhere.ts:3' }, { owed: [owed] })
    expect(() => Temporal.report(mine, again)).toThrow(
      'counter declares "keeps" at test and again at elsewhere.ts:3',
    )
    const decided = Temporal.evidence(
      { ...scope, where: 'elsewhere.ts:3' },
      { owed: [], decided: [{ name: 'keeps', reason: 'r' }] },
    )
    expect(() => Temporal.report(mine, decided)).toThrow('counter declares "keeps"')
  })

  it('reads the place from the call stack when the scope leaves it out', () => {
    expect(Temporal.evidence({ owner: 'here' }, { owed: [owed] }).where).toContain(
      'temporal-evidence.test.ts',
    )
  })
})
