import { Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Conformance from '../src/conformance.js'
import * as Operation from '../src/operation.js'

const Small = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }))

describe('W2 review finding 9: total check samples null combinations for nulls: own', () => {
  it('catches a 3-argument own-nulls operation that throws only on (null, null, null)', () => {
    const op = Operation.define({
      id: 'w2r3.own3AllNull',
      version: 1,
      args: [Small, Small, Small],
      returns: Small,
      nulls: 'own',
      claims: { total: true },
    })
    const table = Operation.implementations(
      'edge',
      Operation.implement(op, (a, b, c) => {
        if (a === null && b === null && c === null) throw new Error('all null refused')
        return a ?? b ?? c ?? 0
      }),
    )

    const report = Conformance.checkOperation(op, table)
    expect(report.ok).toBe(false)
    expect(report.failures[0]).toContain('claims total')
    expect(report.failures[0]).toContain('w2r3.own3AllNull(null, null, null)')
    expect(report.evidence.some(e => e.claims.has('total'))).toBe(false)
  })

  it('catches a 3-argument own-nulls operation that throws only on a two-null combination', () => {
    const op = Operation.define({
      id: 'w2r3.own3TwoNull',
      version: 1,
      args: [Small, Small, Small],
      returns: Small,
      nulls: 'own',
      claims: { total: true },
    })
    const table = Operation.implementations(
      'edge',
      Operation.implement(op, (a, b, c) => {
        if (a === null && b !== null && c === null) throw new Error('two nulls refused')
        return a ?? b ?? c ?? 0
      }),
    )

    const report = Conformance.checkOperation(op, table)
    expect(report.ok).toBe(false)
    expect(report.failures[0]).toContain('claims total')
    expect(report.evidence.some(e => e.claims.has('total'))).toBe(false)
  })

  it('catches a 4-argument own-nulls operation on an arbitrary null combination (within 2^4 cap)', () => {
    const op = Operation.define({
      id: 'w2r3.own4Combo',
      version: 1,
      args: [Small, Small, Small, Small],
      returns: Small,
      nulls: 'own',
      claims: { total: true },
    })
    const table = Operation.implementations(
      'edge',
      Operation.implement(op, (a, b, c, d) => {
        if (a === null && b !== null && c === null && d !== null) {
          throw new Error('4-arg combo refused')
        }
        return a ?? b ?? c ?? d ?? 0
      }),
    )

    const report = Conformance.checkOperation(op, table)
    expect(report.ok).toBe(false)
    expect(report.failures[0]).toContain('claims total')
    expect(report.evidence.some(e => e.claims.has('total'))).toBe(false)
  })

  it('catches a 5-argument own-nulls operation (beyond cap) on all-null and single-null', () => {
    const op = Operation.define({
      id: 'w2r3.own5',
      version: 1,
      args: [Small, Small, Small, Small, Small],
      returns: Small,
      nulls: 'own',
      claims: { total: true },
    })
    const allNullBad = Operation.implementations(
      'allNullBad',
      Operation.implement(op, (a, b, c, d, e) => {
        if (a === null && b === null && c === null && d === null && e === null) {
          throw new Error('5-arg all-null refused')
        }
        return a ?? b ?? c ?? d ?? e ?? 0
      }),
    )
    const reportAll = Conformance.checkOperation(op, allNullBad)
    expect(reportAll.ok).toBe(false)
    expect(reportAll.failures[0]).toContain('w2r3.own5(null, null, null, null, null)')
    expect(reportAll.evidence.some(e => e.claims.has('total'))).toBe(false)

    const singleNullBad = Operation.implementations(
      'singleNullBad',
      Operation.implement(op, (a, b, c, d, e) => {
        if (a !== null && b !== null && c === null && d !== null && e !== null) {
          throw new Error('5-arg single-null refused')
        }
        return a ?? b ?? c ?? d ?? e ?? 0
      }),
    )
    const reportSingle = Conformance.checkOperation(op, singleNullBad)
    expect(reportSingle.ok).toBe(false)
    expect(reportSingle.evidence.some(e => e.claims.has('total'))).toBe(false)
  })

  it('accepts a genuinely total 3-argument own-nulls operation', () => {
    const op = Operation.define({
      id: 'w2r3.own3Total',
      version: 1,
      args: [Small, Small, Small],
      returns: Small,
      nulls: 'own',
      claims: { total: true },
    })
    const table = Operation.implementations(
      'good',
      Operation.implement(op, (a, b, c) => a ?? b ?? c ?? 0),
    )

    const report = Conformance.checkOperation(op, table)
    expect(report.ok, report.failures.join('\n')).toBe(true)
    expect(report.evidence.some(e => e.claims.has('total'))).toBe(true)
  })
})
