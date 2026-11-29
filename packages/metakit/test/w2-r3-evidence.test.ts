import { Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Bool, Eq, Expr, Node, Path, Verdict } from '../src/index.js'
import * as Conformance from '../src/conformance.js'
import * as Fn from '../src/fn.js'
import * as Operation from '../src/operation.js'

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
    expect(Node.$is('Lit')(residual.node)).toBe(false)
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
        Expr.residualize(call, {}, { foreign: goodTable, rewritePolicy: verified }).node,
      ),
    ).toBe(true)

    const badTable = Operation.implementations(
      'bad',
      outerAdd.implementation,
      Operation.implement(innerAdd, (a, b) => Math.min(100, a + b + 1)),
    )

    expect(
      Node.$is('Call')(
        Expr.residualize(call, {}, { foreign: badTable, rewritePolicy: verified }).node,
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

    // Defence in depth: a descriptor whose claims object was built outside Operation.define
    // and mutated after checkOperation still cannot reuse stale evidence.
    const mutableIdentity: { value: number; side: Node.ClaimSide } = { value: 0, side: 'both' }
    const mutableDescriptor: Node.ForeignOp & {
      readonly args: ReadonlyArray<Schema.Top>
      readonly result: Schema.Top
    } = {
      ...add.descriptor,
      claims: { identity: mutableIdentity },
    }
    const customOp: Operation.AnyOperation = { descriptor: mutableDescriptor }
    const table = Operation.implementations(
      'honest',
      Operation.implement(add, (a, b) => Math.min(100, a + b)),
    )
    const report = Conformance.checkOperation(customOp, table)
    expect(report.ok, report.failures.join('\n')).toBe(true)
    const verified = Expr.RewritePolicy.verified(report.evidence)

    const callWith0 = Expr.fromNode<typeof Row.Type, number>(
      Node.Call({ op: mutableDescriptor, args: [$.x.node, Node.Lit({ value: 0 })] }),
    )
    expect(
      Node.$is('Path')(
        Expr.residualize(callWith0, {}, { foreign: table, rewritePolicy: verified }).node,
      ),
    ).toBe(true)

    // Mutate claims.identity.value from 0 to 1 after checking
    mutableIdentity.value = 1

    const callWith1 = Expr.fromNode<typeof Row.Type, number>(
      Node.Call({ op: mutableDescriptor, args: [$.x.node, Node.Lit({ value: 1 })] }),
    )
    const residual = Expr.residualize(callWith1, {}, { foreign: table, rewritePolicy: verified })
    expect(Node.$is('Call')(residual.node)).toBe(true)
    expect(Expr.evaluate(residual, { x: 3 }, { foreign: table })).toBe(4)
    expect(Expr.evaluate(callWith1, { x: 3 }, { foreign: table })).toBe(4)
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
        Expr.residualize(call, {}, { foreign: table, rewritePolicy: forgedPolicy }).node,
      ),
    ).toBe(true)
    expect(
      Node.$is('Call')(
        Expr.residualize(call, {}, { foreign: table, rewritePolicy: forgedProvenPolicy }).node,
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
        Expr.residualize(call, {}, { foreign: table, rewritePolicy: spoofedPolicy }).node,
      ),
    ).toBe(true)
  })
})
