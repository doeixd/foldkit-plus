import { Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Node, Path } from '../src/index.js'
import * as Conformance from '../src/conformance.js'
import * as Operation from '../src/operation.js'
import * as Laws from '../src/ops/lawsForeign.js'

describe('W2 r4 finding F: ForeignRewriteEvidence cannot be forged via Reflect.construct', () => {
  const Small = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }))
  const Row = Schema.Struct({ x: Small })
  const $ = Path.from(Row)

  it('throws on Reflect.construct without the module-private token', () => {
    const add = Operation.define({
      id: 'w2.bad-identity',
      version: 1,
      args: [Schema.Int, Schema.Int],
      returns: Schema.Int,
      nulls: 'strict',
      claims: { identity: { value: 0, side: 'both' } },
    })
    const table = Operation.implementations(
      'bad',
      Operation.implement(add, () => 42),
    )
    const impl = table['w2.bad-identity@1']!
    const snapshots = new Map([['identity', add.descriptor.claims.identity]])

    expect(() =>
      Reflect.construct(Laws.ForeignRewriteEvidence, [
        add.descriptor,
        impl,
        new Set(['identity']),
        'tested',
        snapshots,
        new Map(),
      ]),
    ).toThrow(/checkOperation/)

    expect(() =>
      Reflect.construct(Laws.ForeignRewriteEvidence, [
        Symbol('metakit/ForeignRewriteEvidence'),
        add.descriptor,
        impl,
        new Set(['identity']),
        'tested',
        snapshots,
        new Map(),
      ]),
    ).toThrow(/checkOperation/)
  })

  it('still permits genuine evidence minted by checkOperation', () => {
    const add = Operation.define({
      id: 'w2.good-identity',
      version: 1,
      args: [Small, Small],
      returns: Small,
      nulls: 'strict',
      claims: { identity: { value: 0, side: 'both' } },
    })
    const table = Operation.implementations(
      'good',
      Operation.implement(add, (a, b) => Math.min(100, a + b)),
    )
    const report = Conformance.checkOperation(add, table)
    expect(report.ok, report.failures.join('\n')).toBe(true)
    expect(report.evidence).toHaveLength(1)

    const policy = Expr.RewritePolicy.verified(report.evidence)
    const call = add($.x, 0)
    expect(
      Node.$is('Path')(
        Path.nodeOf(Expr.residualize(call, {}, { foreign: table, rewritePolicy: policy })),
      ),
    ).toBe(true)
  })

  it('cannot be forged via Object.getOwnPropertySymbols and Object.create', () => {
    const good = Operation.define({
      id: 'w2.good-for-symbol-probe',
      version: 1,
      args: [Small, Small],
      returns: Small,
      nulls: 'strict',
      claims: { identity: { value: 0, side: 'both' } },
    })
    const bad = Operation.define({
      id: 'w2.bad-for-symbol-probe',
      version: 1,
      args: [Small, Small],
      returns: Small,
      nulls: 'strict',
      claims: { identity: { value: 0, side: 'both' }, total: true },
    })
    const goodTable = Operation.implementations(
      'good',
      Operation.implement(good, (a, b) => Math.min(100, a + b)),
    )
    const badTable = Operation.implementations(
      'bad',
      Operation.implement(bad, () => 42),
    )

    const genuine = Conformance.checkOperation(good, goodTable).evidence[0]!
    expect(Object.getOwnPropertySymbols(genuine)).toEqual([])

    const forged = Object.create(Object.getPrototypeOf(genuine)) as Laws.ForeignRewriteEvidence
    Object.assign(forged, {
      descriptor: bad.descriptor,
      implementation: badTable['w2.bad-for-symbol-probe@1']!,
      claims: new Set(['identity', 'total']),
      assurance: 'builtin',
    })
    const policy = Expr.RewritePolicy.verified([forged], { minAssurance: 'builtin' })
    expect(Expr.RewritePolicy.applies(policy, bad.descriptor, 'identity', badTable)).toBe(false)
    expect(
      Node.$is('Call')(
        Path.nodeOf(
          Expr.residualize(bad($.x, 0), {}, { foreign: badTable, rewritePolicy: policy }),
        ),
      ),
    ).toBe(true)
  })
})
