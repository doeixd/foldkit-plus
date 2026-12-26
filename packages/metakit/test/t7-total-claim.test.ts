import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Bool, Eq, Expr, Path, Verdict } from '../src/index.js'
import * as Conformance from '../src/conformance.js'
import * as Operation from '../src/operation.js'

const Small = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }))

describe('T7: total claim checking, evidence, describe and compare', () => {
  it('fails checkOperation when a total-claimed op throws on a sampled value', () => {
    const partial = Operation.define({
      id: 't7.throwsOnOne',
      version: 1,
      args: [Small],
      returns: Small,
      nulls: 'strict',
      claims: { total: true },
    })
    const table = Operation.implementations(
      'edge',
      Operation.implement(partial, x => {
        if (x === 1) throw new Error('boom on 1')
        return x
      }),
    )

    const report = Conformance.checkOperation(partial, table)
    expect(report.ok).toBe(false)
    expect(report.failures[0]).toContain('claims total')
    expect(report.failures[0]).toContain('t7.throwsOnOne(1)')
    expect(report.discharges).toMatchObject([
      { obligation: 'law:t7.throwsOnOne@1/total/edge', result: { _tag: 'Broken' } },
    ])
    expect(report.evidence.some(e => e.claims.has('total'))).toBe(false)
  })

  it('fails checkOperation when a strict total-claimed op returns null for non-null arguments', () => {
    const returnsNull = Operation.define({
      id: 't7.returnsNull',
      version: 1,
      args: [Small, Small],
      returns: Small,
      nulls: 'strict',
      claims: { total: true },
    })
    const table = Operation.implementations(
      'edge',
      Operation.implement(returnsNull, (a, b) => (a === 0 && b === 1 ? null : Math.max(a, b))),
    )

    const report = Conformance.checkOperation(returnsNull, table)
    expect(report.ok).toBe(false)
    expect(report.failures[0]).toContain('claims total')
    expect(report.failures[0]).toContain('t7.returnsNull(0, 1)')
    expect(report.evidence.some(e => e.claims.has('total'))).toBe(false)
  })

  it('fails checkOperation when a total-claimed op returns an out-of-Schema value', () => {
    const overflows = Operation.define({
      id: 't7.overflows',
      version: 1,
      args: [Small, Small],
      returns: Small,
      nulls: 'strict',
      claims: { total: true },
    })
    const table = Operation.implementations(
      'edge',
      Operation.implement(overflows, (a, b) => a + b),
    )

    const report = Conformance.checkOperation(overflows, table)
    expect(report.ok).toBe(false)
    expect(report.failures[0]).toContain('claims total')
    expect(report.evidence.some(e => e.claims.has('total'))).toBe(false)
  })

  it('checks null handling for nulls: own total-claimed ops', () => {
    const ownThrowsOnNull = Operation.define({
      id: 't7.ownThrows',
      version: 1,
      args: [Small],
      returns: Small,
      nulls: 'own',
      claims: { total: true },
    })
    const badTable = Operation.implementations(
      'edge',
      Operation.implement(ownThrowsOnNull, x => {
        if (x === null) throw new Error('null refused')
        return x
      }),
    )
    const badReport = Conformance.checkOperation(ownThrowsOnNull, badTable)
    expect(badReport.ok).toBe(false)
    expect(badReport.failures[0]).toContain('claims total')
    expect(badReport.failures[0]).toContain('t7.ownThrows(null)')

    const goodTable = Operation.implementations(
      'edge',
      Operation.implement(ownThrowsOnNull, x => x),
    )
    const goodReport = Conformance.checkOperation(ownThrowsOnNull, goodTable)
    expect(goodReport.ok).toBe(true)
    expect(goodReport.evidence.some(e => e.claims.has('total') && e.assurance === 'tested')).toBe(
      true,
    )
  })

  it('passes for a genuinely total op, yields tested evidence, authorizes judge, and lists lawObligations', () => {
    const clampedAdd = Operation.define({
      id: 't7.clampedAdd',
      version: 1,
      args: [Small, Small],
      returns: Small,
      nulls: 'strict',
      claims: { total: true },
    })
    const table = Operation.implementations(
      'edge',
      Operation.implement(clampedAdd, (a, b) => Math.min(100, a + b)),
    )

    const report = Conformance.checkOperation(clampedAdd, table)
    expect(report.ok, report.failures.join('\n')).toBe(true)
    expect(report.discharges).toMatchObject([
      { obligation: 'law:t7.clampedAdd@1/total/edge', result: { _tag: 'Held' } },
    ])
    expect(report.evidence).toHaveLength(1)
    expect(report.evidence[0]!.claims.has('total')).toBe(true)
    expect(report.evidence[0]!.assurance).toBe('tested')

    const Row = Schema.Struct({ x: Small })
    const $ = Path.from(Row)
    const guard = Bool.and(false, Eq.is(clampedAdd($.x, 1), 0))
    const verified = Expr.RewritePolicy.verified(report.evidence)
    expect(
      Verdict.isFalse(Expr.judge(guard, {}, { foreign: table, rewritePolicy: verified })),
    ).toBe(true)

    const owed = Conformance.lawObligations([clampedAdd], [table])
    expect(owed.map(o => o.name)).toContain('law:t7.clampedAdd@1/total/edge')
  })

  it('includes total in Operation.describe and distinguishes it in Operation.compare', () => {
    const withTotal = Operation.define({
      id: 't7.desc',
      version: 1,
      args: [Small],
      returns: Small,
      nulls: 'strict',
      claims: { total: true },
    })
    const withoutTotal = Operation.define({
      id: 't7.desc',
      version: 1,
      args: [Small],
      returns: Small,
      nulls: 'strict',
    })

    const descWith = Operation.describe(withTotal)
    const descWithout = Operation.describe(withoutTotal)

    expect(descWith.claims.total).toBe(true)
    expect(descWithout.claims.total).toBeUndefined()
    expect(Operation.compare(descWith, descWithout)).toEqual(Option.some('claims differ'))
    expect(Operation.compare(descWith, Operation.describe(withTotal))).toEqual(Option.none())
  })
})
