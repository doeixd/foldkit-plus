import { Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Bool, Eq, Expr, Node, Ord, Path, Transition, Verdict } from '../src/index.js'
import { Abstract } from '../src/abstract.js'
import * as Conformance from '../src/conformance.js'
import * as Operation from '../src/operation.js'

const Flags = Schema.Int.pipe(
  Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  Schema.check(Schema.isLessThanOrEqualTo(0x7fff_ffff)),
)

const flagsOr = Operation.define({
  id: 'flags.or',
  version: 1,
  args: [Flags, Flags],
  returns: Flags,
  nulls: 'strict',
  claims: {
    identity: { value: 0, side: 'both' },
    absorbing: { value: 0x7fff_ffff, result: 0x7fff_ffff, side: 'both' },
    idempotent: true,
    commutative: true,
    associative: true,
  },
})

const flagsClamp = Operation.define({
  id: 'flags.clamp',
  version: 1,
  args: [Flags, Flags, Flags],
  returns: Flags,
  nulls: 'strict',
  claims: {
    monotone: ['up', 'up', 'up'],
    total: true,
  },
})

const flagsNorm = Operation.define({
  id: 'flags.norm',
  version: 1,
  args: [Flags],
  returns: Flags,
  nulls: 'strict',
  claims: {
    idempotent: true,
  },
})

const flagsSub = Operation.define({
  id: 'flags.subFrom',
  version: 1,
  args: [Flags, Flags],
  returns: Flags,
  nulls: 'strict',
  claims: {
    monotone: ['up', 'down'],
    total: true,
  },
})

const flagsMixed = Operation.define({
  id: 'flags.mixed',
  version: 1,
  args: [Flags, Flags],
  returns: Flags,
  nulls: 'strict',
  claims: {
    monotone: ['up', 'none'],
    total: true,
  },
})

const impls = Operation.implementations(
  'readers',
  Operation.implement(flagsOr, (a, b) => a | b),
  Operation.implement(flagsClamp, (x, lo, hi) => Math.min(Math.max(x, lo), Math.max(lo, hi))),
  Operation.implement(flagsNorm, x => x & 0xff),
  Operation.implement(flagsSub, (a, b) => Math.max(0, a - b)),
  Operation.implement(flagsMixed, (a, b) => Math.min(a, b)),
)

const State = Schema.Struct({
  granted: Flags,
  maybe: Schema.NullOr(Flags),
  wide: Schema.Number,
  x: Flags,
  y: Flags,
})
const $ = Path.forSchema(State)

const evidence = [flagsOr, flagsClamp, flagsNorm, flagsSub, flagsMixed].flatMap(
  op => Conformance.checkOperation(op, impls).evidence,
)

const verifiedReading = {
  foreign: impls,
  rewritePolicy: Expr.RewritePolicy.verified(evidence),
} satisfies Expr.ReaderOptions

const trustedPolicy = {
  foreign: impls,
  rewritePolicy: Expr.RewritePolicy.trusted,
} satisfies Expr.ReaderOptions

describe('custom operation readers (partial evaluation and judge)', () => {
  it('rewrites identity when the operand lies within the argument Schema, not on a wider Schema', () => {
    const narrowed = Expr.residualize(flagsOr($.granted, 0), {}, verifiedReading)
    expect(Node.$is('Path')(Path.nodeOf(narrowed))).toBe(true)

    const nullable = Expr.residualize(flagsOr($.maybe, 0), {}, verifiedReading)
    expect(Node.$is('Path')(Path.nodeOf(nullable))).toBe(true)

    // Wide number may hold 2^31, which flagsOr refuses; must stay a Call.
    const wide = Expr.residualize(flagsOr($.wide, 0), {}, verifiedReading)
    expect(Node.$is('Call')(Path.nodeOf(wide))).toBe(true)

    // Without rewritePolicy, stays a Call.
    const noPolicy = Expr.residualize(flagsOr($.granted, 0), {}, { foreign: impls })
    expect(Node.$is('Call')(Path.nodeOf(noPolicy))).toBe(true)

    // Without implementation, stays a Call.
    const unsupported = Expr.residualize(flagsOr($.granted, 0), {})
    expect(Node.$is('Call')(Path.nodeOf(unsupported))).toBe(true)
  })

  it('keeps the identity call when only the result Schema admits the operand', () => {
    const Bit = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1 }))
    const bitOr = Operation.define({
      id: 'bit.or',
      version: 1,
      args: [Bit, Bit],
      returns: Flags,
      nulls: 'strict',
      claims: { identity: { value: 0, side: 'both' } },
    })
    const foreign = Operation.implementations(
      'bits',
      Operation.implement(bitOr, (a, b) => a | b),
    )
    const options = { foreign, rewritePolicy: Expr.RewritePolicy.trusted }
    const { bit, flags } = Path.forEnv({ bit: Schema.Literal(1), flags: Flags })
    expect(Path.nodeOf(Expr.residualize(bitOr(bit, 0), {}, options))).toEqual(Path.nodeOf(bit))

    const residual = Expr.residualize(bitOr(flags, 0), {}, options)
    expect(Node.$is('Call')(Path.nodeOf(residual))).toBe(true)
    expect(Expr.evalResult(residual, { bit: 1, flags: 2 }, { foreign })).toMatchObject({
      failure: { reason: 'ill-typed' },
    })
  })

  it('rewrites absorbing only when the dropped operand cannot refuse and is non-null', () => {
    const absorbed = Path.nodeOf(
      Expr.residualize(flagsOr($.granted, 0x7fff_ffff), {}, verifiedReading),
    )
    expect(Node.$is('Lit')(absorbed) && absorbed.value === 0x7fff_ffff).toBe(true)

    // Nullable operand may be null, where strict flagsOr returns null, not 0x7fffffff.
    const nullable = Expr.residualize(flagsOr($.maybe, 0x7fff_ffff), {}, verifiedReading)
    expect(Node.$is('Call')(Path.nodeOf(nullable))).toBe(true)

    const judged = Expr.judge(
      Eq.is(flagsOr($.granted, 0x7fff_ffff), 0x7fff_ffff),
      {},
      verifiedReading,
    )
    expect(Verdict.isTrue(judged)).toBe(true)

    const judgedNullable = Expr.judge(
      Eq.is(flagsOr($.maybe, 0x7fff_ffff), 0x7fff_ffff),
      {},
      verifiedReading,
    )
    expect(Verdict.isUnknown(judgedNullable)).toBe(true)
  })

  it('rewrites binary and unary idempotent calls', () => {
    const bin = Expr.residualize(flagsOr($.granted, $.granted), {}, verifiedReading)
    expect(Node.$is('Path')(Path.nodeOf(bin))).toBe(true)

    const un = Path.nodeOf(Expr.residualize(flagsNorm(flagsNorm($.granted)), {}, verifiedReading))
    expect(Node.$is('Call')(un) && un.args.length === 1 && Node.$is('Path')(un.args[0]!)).toBe(true)

    const judgedBin = Expr.judge(
      Eq.is(flagsOr($.granted, $.granted), $.granted),
      {},
      verifiedReading,
    )
    expect(Verdict.isTrue(judgedBin)).toBe(true)

    const judgedIdentity = Expr.judge(Eq.is(flagsOr($.granted, 0), $.granted), {}, verifiedReading)
    expect(Verdict.isTrue(judgedIdentity)).toBe(true)

    // Reflexive Eq.is on a foreign call stays Unknown (a call may refuse), while
    // residualizing flagsOr(flagsNorm(flagsNorm($.granted)), flagsNorm($.granted))
    // collapses both unary and binary idempotence to flagsNorm($.granted).
    const collapsed = Path.nodeOf(
      Expr.residualize(
        flagsOr(flagsNorm(flagsNorm($.granted)), flagsNorm($.granted)),
        {},
        verifiedReading,
      ),
    )
    expect(
      Node.$is('Call')(collapsed) &&
        collapsed.op.id === flagsNorm.descriptor.id &&
        collapsed.args.length === 1 &&
        Node.$is('Path')(collapsed.args[0]!),
    ).toBe(true)
  })

  it('under trusted itself, a claim rewrites with no evidence', () => {
    const rewritten = Expr.residualize(flagsOr($.granted, 0), {}, trustedPolicy)
    expect(Node.$is('Path')(Path.nodeOf(rewritten))).toBe(true)
    const verifiedEmpty = Expr.residualize(
      flagsOr($.granted, 0),
      {},
      {
        foreign: impls,
        rewritePolicy: Expr.RewritePolicy.verified([]),
      },
    )
    expect(Node.$is('Call')(Path.nodeOf(verifiedEmpty))).toBe(true)
  })

  it('a false claim with no evidence is not used under verified', () => {
    // Claims identity 1 on a sum, but a + 1 is not a.
    const falseIdentity = Operation.define({
      id: 'flags.falseIdentity',
      version: 1,
      args: [Flags, Flags],
      returns: Flags,
      nulls: 'strict',
      claims: { identity: { value: 1, side: 'both' } },
    })
    const falseImpls = Operation.implementations(
      'false',
      Operation.implement(falseIdentity, (a, b) => Math.min(a + b, 0x7fff_ffff)),
    )
    const report = Conformance.checkOperation(falseIdentity, falseImpls)
    expect(report.ok).toBe(false)
    const expr = falseIdentity($.granted, 1)
    const reading = (policy: Expr.ForeignRewritePolicy) => ({
      foreign: falseImpls,
      rewritePolicy: policy,
    })
    expect(
      Node.$is('Call')(
        Path.nodeOf(
          Expr.residualize(expr, {}, reading(Expr.RewritePolicy.verified(report.evidence))),
        ),
      ),
    ).toBe(true)
    expect(
      Node.$is('Call')(
        Path.nodeOf(Expr.residualize(expr, {}, reading(Expr.RewritePolicy.verified([])))),
      ),
    ).toBe(true)
    // The same claim does rewrite under trusted, which is what verified guards against.
    expect(
      Node.$is('Path')(
        Path.nodeOf(Expr.residualize(expr, {}, reading(Expr.RewritePolicy.trusted))),
      ),
    ).toBe(true)
  })
})

describe('custom operation readers (abstract checker)', () => {
  it('bounds monotone custom calls when implementations are provided, and is Unknown without them', () => {
    const goal = Ord.lte(flagsClamp($.x, 0, 10), 10)
    expect(Verdict.isUnknown(Abstract.checkInvariant(State, goal))).toBe(true)
    expect(Verdict.isTrue(Abstract.checkInvariant(State, goal, verifiedReading))).toBe(true)
    expect(
      Verdict.isTrue(
        Abstract.checkInvariant(State, Ord.gte(flagsClamp($.x, 0, 10), 0), verifiedReading),
      ),
    ).toBe(true)
  })

  it('K29: reads a monotone call as any custom term unless a policy applies the claim', () => {
    const Ten = Schema.Int.pipe(Schema.check(Schema.isBetween({ minimum: 0, maximum: 10 })))
    // Claims monotone up; it is, except for a spike at 5 its corners never see.
    const spiky = Operation.define({
      id: 'flags.spiky',
      version: 1,
      args: [Ten],
      returns: Flags,
      nulls: 'strict',
      claims: { monotone: ['up'], total: true },
    })
    const spikyImpls = Operation.implementations(
      'spiky',
      Operation.implement(spiky, x => (x === 5 ? 100 : x)),
    )
    const Small = Schema.Struct({ x: Ten })
    const s = Path.forSchema(Small)
    // spiky(5) is 100: read from the claim, the corners 0 and 10 would prove it at most 10.
    const goal = Ord.lte(spiky(s.x), 10)
    expect(
      Verdict.isTrue(
        Abstract.checkInvariant(Small, goal, {
          foreign: spikyImpls,
          rewritePolicy: Expr.RewritePolicy.trusted,
        }),
      ),
    ).toBe(true)
    const report = Conformance.checkOperation(spiky, spikyImpls)
    expect(report.ok).toBe(false)
    for (const reading of [
      { foreign: spikyImpls },
      { foreign: spikyImpls, rewritePolicy: Expr.RewritePolicy.verified(report.evidence) },
    ]) {
      expect(Verdict.isUnknown(Abstract.checkInvariant(Small, goal, reading))).toBe(true)
    }
    // An honest claim narrows with its own evidence, and with no other.
    const halved = Operation.define({
      id: 'flags.halved',
      version: 1,
      args: [Ten],
      returns: Flags,
      nulls: 'strict',
      claims: { monotone: ['up'], total: true },
    })
    const halvedImpls = Operation.implementations(
      'halved',
      Operation.implement(halved, x => Math.floor(x / 2)),
    )
    const honest = Ord.lte(halved(s.x), 5)
    const honestReport = Conformance.checkOperation(halved, halvedImpls)
    expect(honestReport.ok).toBe(true)
    const under = (evidence: typeof report.evidence) =>
      Abstract.checkInvariant(Small, honest, {
        foreign: halvedImpls,
        rewritePolicy: Expr.RewritePolicy.verified(evidence),
      })
    expect(Verdict.isTrue(under(honestReport.evidence))).toBe(true)
    expect(Verdict.isUnknown(under(report.evidence))).toBe(true)
  })

  it('stays Unknown when an interval end is unbounded or non-integer for an integer argument Schema', () => {
    const Unbounded = Schema.Struct({ x: Schema.Int })
    const u = Path.forSchema(Unbounded)
    expect(
      Verdict.isUnknown(
        Abstract.checkInvariant(Unbounded, Ord.lte(flagsClamp(u.x, 0, 10), 10), verifiedReading),
      ),
    ).toBe(true)

    const Real = Schema.Struct({
      x: Schema.Number.pipe(Schema.check(Schema.isBetween({ minimum: 0, maximum: 10 }))),
    })
    const r = Path.forSchema(Real)
    expect(
      Verdict.isUnknown(
        Abstract.checkInvariant(Real, Ord.lte(flagsClamp(r.x, 0, 10), 10), verifiedReading),
      ),
    ).toBe(true)
  })

  it('does not call a result unrefused when an integer argument gets a non-integral interval', () => {
    // The result Schema is not an integer, so only the argument's own integrality decides.
    const Whole = Schema.Int.pipe(Schema.check(Schema.isBetween({ minimum: 0, maximum: 10 })))
    const Ratio = Schema.Number.pipe(Schema.check(Schema.isBetween({ minimum: 0, maximum: 100 })))
    const twice = Operation.define({
      id: 'flags.twice',
      version: 1,
      args: [Whole],
      returns: Ratio,
      nulls: 'strict',
      claims: { monotone: ['up'], total: true },
    })
    const twiceImpls = Operation.implementations(
      'twice',
      Operation.implement(twice, x => x * 2),
    )
    const twiceEvidence = Conformance.checkOperation(twice, twiceImpls).evidence
    const reading = {
      foreign: twiceImpls,
      rewritePolicy: Expr.RewritePolicy.verified(twiceEvidence),
    } satisfies Expr.ReaderOptions
    const Ints = Schema.Struct({ x: Whole })
    const Reals = Schema.Struct({
      x: Schema.Number.pipe(Schema.check(Schema.isBetween({ minimum: 0, maximum: 10 }))),
    })
    const i = Path.forSchema(Ints)
    const r = Path.forSchema(Reals)
    // 2.5 is in the interval but twice refuses it, so the call is not known to return.
    expect(Verdict.isTrue(Abstract.checkInvariant(Ints, Ord.lte(twice(i.x), 20), reading))).toBe(
      true,
    )
    expect(
      Verdict.isUnknown(Abstract.checkInvariant(Reals, Ord.lte(twice(r.x), 20), reading)),
    ).toBe(true)
  })

  it('handles down and none monotone directions accurately', () => {
    const Small = Schema.Struct({
      x: Schema.Int.pipe(
        Schema.check(Schema.isGreaterThanOrEqualTo(0)),
        Schema.check(Schema.isLessThanOrEqualTo(10)),
      ),
      y: Schema.Int.pipe(
        Schema.check(Schema.isGreaterThanOrEqualTo(0)),
        Schema.check(Schema.isLessThanOrEqualTo(5)),
      ),
    })
    const s = Path.forSchema(Small)
    // flagsSub(100, x) with x in [0, 10] is in [90, 100].
    expect(
      Verdict.isTrue(
        Abstract.checkInvariant(Small, Ord.gte(flagsSub(100, s.x), 90), verifiedReading),
      ),
    ).toBe(true)
    expect(
      Verdict.isFalse(
        Abstract.checkInvariant(Small, Ord.lt(flagsSub(100, s.x), 90), verifiedReading),
      ),
    ).toBe(true)

    // 'none' position works on singleton literal, stays Unknown on non-singleton interval.
    expect(
      Verdict.isTrue(
        Abstract.checkInvariant(Small, Ord.lte(flagsMixed(s.x, 5), 5), verifiedReading),
      ),
    ).toBe(true)
    expect(
      Verdict.isUnknown(
        Abstract.checkInvariant(Small, Ord.lte(flagsMixed(s.x, s.y), 10), verifiedReading),
      ),
    ).toBe(true)
  })

  it('threads foreign implementations through Abstract.checkTransition', () => {
    const Capped = Schema.Struct({ x: Flags }).pipe(Expr.refine($ => Ord.lte($.x, 10)))
    const Input = Schema.Struct({ next: Flags })
    const step = Transition.make({
      state: Capped,
      input: Input,
      apply: ({ state, input }) => [Transition.set(state.x, flagsClamp(input.next, 0, 10))],
    })
    expect(Verdict.isUnknown(Abstract.checkTransition(Capped, step))).toBe(true)
    expect(Verdict.isTrue(Abstract.checkTransition(Capped, step, verifiedReading))).toBe(true)
  })

  it('gates foreign claim rewrites on bound evidence in verified mode and invalidates on rebind (#648 P0 #3)', () => {
    // Operation claiming identity 0, with one honest impl and one lying impl (+1).
    const maybeAdd = Operation.define({
      id: 'test.maybeAdd',
      version: 1,
      args: [Flags, Flags],
      returns: Flags,
      nulls: 'strict',
      claims: { identity: { value: 0, side: 'both' } },
    })
    const honestImpls = Operation.implementations(
      'honest',
      Operation.implement(maybeAdd, (a, b) => a + b),
    )
    const lyingImpls = Operation.implementations(
      'lying',
      Operation.implement(maybeAdd, (a, b) => a + b + 1),
    )

    const expr = maybeAdd($.granted, 0)
    const eqExpr = Eq.is(expr, $.granted)

    // 1. Conservative verified mode with no evidence: refuses to rewrite -> preserves Call & Unknown, matching lyingImpls eval!
    const verifiedNoEvidence = {
      foreign: lyingImpls,
      rewritePolicy: Expr.RewritePolicy.verified([]),
    } satisfies Expr.ReaderOptions
    const keptResidual = Expr.residualize(expr, {}, verifiedNoEvidence)
    expect(Node.$is('Call')(Path.nodeOf(keptResidual))).toBe(true)
    expect(Verdict.isUnknown(Expr.judge(eqExpr, {}, verifiedNoEvidence))).toBe(true)
    expect(
      Expr.evaluate(
        keptResidual,
        { granted: 5, maybe: null, wide: 0, x: 0, y: 0 },
        verifiedNoEvidence,
      ),
    ).toBe(6)

    // 2. Evidence produced by checkOperation ('tested'): fails against lyingImpls, succeeds against honestImpls, and does NOT satisfy 'proven'.
    const lyingReport = Conformance.checkOperation(maybeAdd, lyingImpls)
    expect(lyingReport.ok).toBe(false)
    expect(lyingReport.evidence).toEqual([])

    const honestReport = Conformance.checkOperation(maybeAdd, honestImpls)
    expect(honestReport.ok).toBe(true)
    expect(honestReport.evidence.length).toBeGreaterThan(0)

    expect(
      Node.$is('Call')(
        Path.nodeOf(
          Expr.residualize(
            expr,
            {},
            {
              foreign: honestImpls,
              rewritePolicy: Expr.RewritePolicy.verified(honestReport.evidence, {
                minAssurance: 'proven',
              }),
            },
          ),
        ),
      ),
    ).toBe(true)

    // 3. Matching bound evidence at required assurance enables rewrite.
    const verifiedHonest = Expr.RewritePolicy.verified(honestReport.evidence)
    const rewritten = Expr.residualize(
      expr,
      {},
      {
        foreign: honestImpls,
        rewritePolicy: verifiedHonest,
      },
    )
    expect(Node.$is('Path')(Path.nodeOf(rewritten))).toBe(true)
    expect(
      Verdict.isTrue(
        Expr.judge(
          eqExpr,
          {},
          {
            foreign: honestImpls,
            rewritePolicy: verifiedHonest,
          },
        ),
      ),
    ).toBe(true)

    // 4. Rebinding the same op id@version to a different implementation invalidates prior evidence!
    const afterRebind = Expr.residualize(
      expr,
      {},
      {
        foreign: lyingImpls,
        rewritePolicy: verifiedHonest,
      },
    )
    expect(Node.$is('Call')(Path.nodeOf(afterRebind))).toBe(true)
    expect(
      Verdict.isUnknown(
        Expr.judge(
          eqExpr,
          {},
          {
            foreign: lyingImpls,
            rewritePolicy: verifiedHonest,
          },
        ),
      ),
    ).toBe(true)

    // 5. claims.total: parity between residualize and judge, gated by policy AND argument Schema fit!
    const totalCheck = Operation.define({
      id: 'test.isEvenFlag',
      version: 1,
      args: [Flags],
      returns: Schema.Boolean,
      nulls: 'strict',
      claims: { total: true },
    })
    const totalImpls = Operation.implementations(
      'total',
      Operation.implement(totalCheck, x => x % 2 === 0),
    )
    // checkOperation checks total and yields tested evidence (T7)
    const totalReport = Conformance.checkOperation(totalCheck, totalImpls)
    expect(totalReport.ok).toBe(true)
    expect(totalReport.evidence).toHaveLength(1)
    expect(totalReport.evidence[0]!.claims.has('total')).toBe(true)

    // On $.granted (fits Flags): absent policy or verified without total evidence keeps Unknown/Call; verified with total evidence or trusted absorbs to False/Lit(false)!
    const onGranted = Bool.and(false, totalCheck($.granted))
    expect(
      Verdict.isUnknown(
        Expr.judge(
          onGranted,
          {},
          { foreign: totalImpls, rewritePolicy: Expr.RewritePolicy.verified([]) },
        ),
      ),
    ).toBe(true)
    expect(
      Node.$is('Call')(
        Path.nodeOf(
          Expr.residualize(
            onGranted,
            {},
            { foreign: totalImpls, rewritePolicy: Expr.RewritePolicy.verified([]) },
          ),
        ),
      ),
    ).toBe(true)

    const verifiedTotalOpts = {
      foreign: totalImpls,
      rewritePolicy: Expr.RewritePolicy.verified(totalReport.evidence),
    } satisfies Expr.ReaderOptions
    expect(Verdict.isFalse(Expr.judge(onGranted, {}, verifiedTotalOpts))).toBe(true)
    const verifiedFolded = Path.nodeOf(Expr.residualize(onGranted, {}, verifiedTotalOpts))
    expect(Node.$is('Lit')(verifiedFolded) && verifiedFolded.value === false).toBe(true)

    const trustedTotalOpts = {
      foreign: totalImpls,
      rewritePolicy: Expr.RewritePolicy.trusted,
    } satisfies Expr.ReaderOptions
    expect(Verdict.isFalse(Expr.judge(onGranted, {}, trustedTotalOpts))).toBe(true)
    const foldedTotal = Path.nodeOf(Expr.residualize(onGranted, {}, trustedTotalOpts))
    expect(Node.$is('Lit')(foldedTotal) && foldedTotal.value === false).toBe(true)

    // On $.wide (Schema.Number — may be -5 or NaN, which fails Flags checkArgs!): must stay Unknown/Call in BOTH judge and residualize!
    const onWide = Bool.and(false, totalCheck($.wide))
    expect(Verdict.isUnknown(Expr.judge(onWide, {}, trustedTotalOpts))).toBe(true)
    expect(Node.$is('Call')(Path.nodeOf(Expr.residualize(onWide, {}, trustedTotalOpts)))).toBe(true)
  })
})
