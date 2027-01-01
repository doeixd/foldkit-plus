import { Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Bool, Eq, Expr, Node, Path, Verdict } from '../src/index.js'
import * as Conformance from '../src/conformance.js'
import * as Fn from '../src/fn.js'
import * as Operation from '../src/operation.js'
import { claimOf } from '../src/comparedCases.js'
import { issueForeignEvidence } from '../src/ops/lawsForeign.js'

const Small = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }))
const Row = Schema.Struct({ x: Small })
const $ = Path.from(Row)

describe('W2 review finding 2: rewrite evidence cannot outlive what it proved', () => {
  it('(a) invalidates derived operation total evidence when a dependency is rebound', () => {
    const inner = Operation.define({
      id: 'w2r3.inner',
      version: 1,
      args: [Small],
      returns: Small,
      nulls: 'strict',
    })
    const innerGood = Operation.implement(inner, x => x)
    const innerTable = Operation.implementations('innerGood', innerGood)

    const definition = Fn.make({ x: Small }, ({ x }) => inner(x)).returns(Small)
    const outer = Operation.derived({
      id: 'w2r3.outer',
      version: 1,
      definition,
      args: p => [p.x],
      claims: { total: true },
      foreign: innerTable,
    })

    const goodTable = Operation.implementations('good', outer.implementation)
    const report = Conformance.checkOperation(outer, goodTable)
    expect(report.ok, report.failures.join('\n')).toBe(true)
    expect(report.evidence).toHaveLength(1)

    const verified = Expr.RewritePolicy.verified(report.evidence)
    const guard = Bool.and(false, Eq.is(outer($.x), 0))

    // With the original dependency binding, evidence applies.
    expect(
      Verdict.isFalse(Expr.judge(guard, {}, { foreign: goodTable, rewritePolicy: verified })),
    ).toBe(true)

    // Rebinding only the dependency to one that throws refuses at x = 1.
    const innerThrows = Operation.implement(inner, () => {
      throw new Error('dependency boom')
    })
    const badTable = Operation.implementations('bad', outer.implementation, innerThrows)

    expect(Result.isFailure(Expr.evalResult(guard, { x: 1 }, { foreign: badTable }))).toBe(true)
    expect(
      Verdict.isUnknown(Expr.judge(guard, {}, { foreign: badTable, rewritePolicy: verified })),
    ).toBe(true)
    const residual = Expr.residualize(guard, {}, { foreign: badTable, rewritePolicy: verified })
    expect(Node.$is('Lit')(Path.nodeOf(residual))).toBe(false)
    expect(Result.isFailure(Expr.evalResult(residual, { x: 1 }, { foreign: badTable }))).toBe(true)
  })

  it('(a2) invalidates derived identity evidence when a dependency supplied at evaluation is rebound', () => {
    const innerAdd = Operation.define({
      id: 'w2r3.innerAdd',
      version: 1,
      args: [Small, Small],
      returns: Small,
      nulls: 'strict',
    })
    const outerAddDef = Fn.make({ a: Small, b: Small }, ({ a, b }) => innerAdd(a, b)).returns(Small)
    const outerAdd = Operation.derived({
      id: 'w2r3.outerAdd',
      version: 1,
      definition: outerAddDef,
      args: p => [p.a, p.b],
      claims: { identity: { value: 0, side: 'both' } },
    })

    const goodTable = Operation.implementations(
      'good',
      outerAdd.implementation,
      Operation.implement(innerAdd, (a, b) => Math.min(100, a + b)),
    )
    const report = Conformance.checkOperation(outerAdd, goodTable)
    expect(report.ok, report.failures.join('\n')).toBe(true)

    const verified = Expr.RewritePolicy.verified(report.evidence)
    const call = outerAdd($.x, 0)

    expect(
      Node.$is('Path')(
        Path.nodeOf(Expr.residualize(call, {}, { foreign: goodTable, rewritePolicy: verified })),
      ),
    ).toBe(true)

    const badTable = Operation.implementations(
      'bad',
      outerAdd.implementation,
      Operation.implement(innerAdd, (a, b) => Math.min(100, a + b + 1)),
    )

    expect(
      Node.$is('Call')(
        Path.nodeOf(Expr.residualize(call, {}, { foreign: badTable, rewritePolicy: verified })),
      ),
    ).toBe(true)
    expect(
      Verdict.isUnknown(
        Expr.judge(Eq.is(call, $.x), {}, { foreign: badTable, rewritePolicy: verified }),
      ),
    ).toBe(true)
  })

  it('(a3) invalidates derived evidence when a transitive dependency is rebound', () => {
    const leaf = Operation.define({
      id: 'w2r3.leaf',
      version: 1,
      args: [Small],
      returns: Small,
      nulls: 'strict',
    })
    const midDefinition = Fn.make({ x: Small }, ({ x }) => leaf(x)).returns(Small)
    const mid = Operation.derived({
      id: 'w2r3.mid',
      version: 1,
      definition: midDefinition,
      args: p => [p.x],
    })
    const topDefinition = Fn.make({ x: Small }, ({ x }) => mid(x)).returns(Small)
    const top = Operation.derived({
      id: 'w2r3.top',
      version: 1,
      definition: topDefinition,
      args: p => [p.x],
      claims: { total: true },
    })

    const goodTable = Operation.implementations(
      'good',
      top.implementation,
      mid.implementation,
      Operation.implement(leaf, x => x),
    )
    const report = Conformance.checkOperation(top, goodTable)
    expect(report.ok, report.failures.join('\n')).toBe(true)

    const verified = Expr.RewritePolicy.verified(report.evidence)
    const guard = Bool.and(false, Eq.is(top($.x), 0))
    expect(
      Verdict.isFalse(Expr.judge(guard, {}, { foreign: goodTable, rewritePolicy: verified })),
    ).toBe(true)

    const badTable = Operation.implementations(
      'bad',
      top.implementation,
      mid.implementation,
      Operation.implement(leaf, () => {
        throw new Error('leaf boom')
      }),
    )
    expect(
      Verdict.isUnknown(Expr.judge(guard, {}, { foreign: badTable, rewritePolicy: verified })),
    ).toBe(true)
  })

  it('(b) freezes claims on Operation.define and Operation.derived, and rejects mutated claims via snapshot', () => {
    const add = Operation.define({
      id: 'w2r3.add',
      version: 1,
      args: [Small, Small],
      returns: Small,
      nulls: 'strict',
      claims: { identity: { value: 0, side: 'both' } },
    })
    const derivedAddDef = Fn.make({ a: Small, b: Small }, ({ a, b }) => add(a, b)).returns(Small)
    const derivedAdd = Operation.derived({
      id: 'w2r3.derivedAdd',
      version: 1,
      definition: derivedAddDef,
      args: p => [p.a, p.b],
      claims: { identity: { value: 0, side: 'both' } },
    })

    expect(Object.isFrozen(add.descriptor.claims)).toBe(true)
    expect(Object.isFrozen(add.descriptor.claims.identity)).toBe(true)
    expect(Object.isFrozen(derivedAdd.descriptor.claims)).toBe(true)
    expect(Object.isFrozen(derivedAdd.descriptor.claims.identity)).toBe(true)
    expect(() => Object.assign(add.descriptor.claims.identity, { value: 1 })).toThrow(TypeError)
    expect(() => Object.assign(derivedAdd.descriptor.claims.identity, { value: 1 })).toThrow(
      TypeError,
    )

    const implementation = Operation.implement(add, (a, b) => Math.min(100, a + b))
    const table = Operation.implementations('honest', implementation)
    // A public descriptor is frozen. At the issuer boundary hold the descriptor,
    // binding and claim name fixed and vary only which sides were checked.
    const permits = (side: 'left' | 'both') => {
      const sides = side === 'left' ? ['left'] : ['left', 'right']
      const checks = claimOf(sides)
      sides.forEach((at, index) => {
        const term = at === 'left' ? add(0, 7) : add(7, 0)
        expect(Expr.evaluate(term, {}, { foreign: table })).toBe(7)
        checks.compared(index)
      })
      const evidence = issueForeignEvidence(
        add.descriptor,
        implementation.entry,
        {
          identity: { value: 0, side },
          absorbing: undefined,
          associative: undefined,
          commutative: undefined,
          idempotent: undefined,
          invertible: undefined,
          monotone: undefined,
          total: undefined,
        },
        [{ claim: 'identity', counted: Result.getOrThrow(checks.settle()) }],
        table,
        [],
      )
      const policy = Expr.RewritePolicy.verified([evidence])
      return Expr.RewritePolicy.applies(policy, add.descriptor, 'identity', table)
    }
    expect(permits('left')).toBe(false)
    expect(permits('both')).toBe(true)

    // A copy of the descriptor, whose claims could change after a check, is refused by the check, and no term is made of it.
    const copied: Operation.Top = { ...add, descriptor: { ...add.descriptor } }
    expect(() => Conformance.checkOperation(copied, table)).toThrow(
      'the operator "w2r3.add@1" this copy of MetaKit did not make',
    )
    expect(() =>
      Expr.fromNode<typeof Row.Type, number>(
        Node.Call({ op: copied.descriptor, args: [Path.nodeOf($.x), Node.Lit({ value: 0 })] }),
      ),
    ).toThrow('the operator "w2r3.add@1" this copy of MetaKit did not make')
  })

  it('(c) rejects hand-written structural evidence at compile time and run time', () => {
    const add = Operation.define({
      id: 'w2r3.forgedAdd',
      version: 1,
      args: [Small, Small],
      returns: Small,
      nulls: 'strict',
      claims: { identity: { value: 0, side: 'both' }, total: true },
    })
    const impl = Operation.implement(add, (a, b) => Math.min(100, a + b))
    const table = Operation.implementations('honest', impl)
    const realReport = Conformance.checkOperation(add, table)
    expect(realReport.ok).toBe(true)

    const assurance: Expr.EvidenceAssurance = 'proven'
    const forged = {
      descriptor: add.descriptor,
      implementation: impl.entry,
      claims: new Set<Expr.ForeignClaimKind>(['identity', 'total']),
      assurance,
    }
    // @ts-expect-error hand-written structural object cannot satisfy opaque ForeignRewriteEvidence
    const forgedPolicy = Expr.RewritePolicy.verified([forged])
    // @ts-expect-error hand-written structural object cannot satisfy opaque ForeignRewriteEvidence
    const forgedProvenPolicy = Expr.RewritePolicy.verified([forged], { minAssurance: 'proven' })

    const call = add($.x, 0)
    expect(
      Node.$is('Call')(
        Path.nodeOf(Expr.residualize(call, {}, { foreign: table, rewritePolicy: forgedPolicy })),
      ),
    ).toBe(true)
    expect(
      Node.$is('Call')(
        Path.nodeOf(
          Expr.residualize(call, {}, { foreign: table, rewritePolicy: forgedProvenPolicy }),
        ),
      ),
    ).toBe(true)
    expect(
      Verdict.isUnknown(
        Expr.judge(Eq.is(call, $.x), {}, { foreign: table, rewritePolicy: forgedPolicy }),
      ),
    ).toBe(true)
    expect(
      Verdict.isUnknown(
        Expr.judge(
          Bool.and(false, Eq.is(add($.x, 1), 0)),
          {},
          { foreign: table, rewritePolicy: forgedPolicy },
        ),
      ),
    ).toBe(true)

    // Spoofing the prototype via Object.create must also fail the private-brand check at run time.
    const proto: object = Object.getPrototypeOf(realReport.evidence[0]!)
    const spoofed: object = Object.assign(Object.create(proto), forged)
    // @ts-expect-error spoofed object cannot satisfy opaque ForeignRewriteEvidence
    const spoofedPolicy = Expr.RewritePolicy.verified([spoofed])
    expect(
      Node.$is('Call')(
        Path.nodeOf(Expr.residualize(call, {}, { foreign: table, rewritePolicy: spoofedPolicy })),
      ),
    ).toBe(true)
  })
})
