import { inspect } from 'node:util'
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Node, Num, Opt, Ord, Path, Verdict } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Artifact from '@doeixd/metakit/artifact'
import { attestClaims, sameAnswer } from '@doeixd/metakit/build'
import { Text } from '@doeixd/metakit/domain'
import * as Operation from '@doeixd/metakit/operation'
import { EMPTY_FOREIGN } from '../src/implementationTable.js'
import { evalNode } from '../src/ops/eval.js'
import { specializeNode } from '../src/ops/residualize.js'

const StockModel = Schema.Struct({
  qty: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 })),
}).annotate({ identifier: 'StockModel' })

const stockPath = Path.from(StockModel)

describe('W12 item 20: probe and core done-when clauses', () => {
  it('decides qty > 0 as True under Schema facts and drops the If with zero reads of qty', () => {
    const cond = Ord.gt(stockPath.qty, 0)
    const label = Expr.when(cond, { then: 'In stock', else: 'Unavailable' })
    const facts = Abstract.facts(StockModel)

    // Without facts: judge is Unknown and residual keeps the If and its read of qty.
    expect(Verdict.isUnknown(Expr.judge(cond, {}))).toBe(true)
    const withoutFacts = Expr.residualize(label, {})
    expect(Node.$is('If')(Path.nodeOf(withoutFacts))).toBe(true)
    expect(Expr.reads(withoutFacts)).toEqual(Option.some([['qty']]))

    // With facts: judge is True with static proof evidence, not concrete.
    const judged = Expr.judge(cond, {}, { facts })
    expect(Verdict.isTrue(judged)).toBe(true)
    if (Verdict.isTrue(judged)) {
      expect(Option.isSome(judged.evidence)).toBe(true)
      expect(Option.getOrThrow(judged.evidence).tier).not.toBe('concrete')
    }

    // Specialize drops the If completely, leaves no read of qty, and records the Schema assumption.
    const { expr: residual, receipt } = Expr.specialize(label, {}, { facts })
    expect(Node.$is('Lit')(Path.nodeOf(residual))).toBe(true)
    expect(Expr.eval(residual, { qty: 10 })).toBe('In stock')
    expect(Expr.reads(residual)).toEqual(Option.some([]))
    expect(Expr.reads(label)).toEqual(Option.some([['qty']]))

    // Residual hash differs from authored hash and matches the literal's hash.
    const authoredHash = Effect.runSync(Artifact.fingerprint(label))
    const residualHash = Effect.runSync(Artifact.fingerprint(residual))
    const literalHash = Effect.runSync(Artifact.fingerprint(Expr.lit('In stock')))
    expect(residualHash).not.toBe(authoredHash)
    expect(residualHash).toBe(literalHash)

    // Receipt names StockModel with decoded scope and state-preservation condition.
    expect(receipt.assumptions).toHaveLength(1)
    const [assumption] = receipt.assumptions
    expect(assumption).toBeDefined()
    if (assumption !== undefined && Expr.Assumption.$is('Schema')(assumption)) {
      expect(assumption.schema).toBe(StockModel)
      expect(assumption.at).toEqual([])
      expect(assumption.label).toEqual(Option.some('StockModel'))
      expect(assumption.scope).toBe('decoded')
      expect(assumption.condition).toContain('decoded')
      expect(assumption.condition).toContain('preserved')
    } else {
      expect.unreachable('expected a Schema assumption')
    }

    // Applied records the fact decision with proof evidence; nothing was left alone.
    expect(receipt.applied).toHaveLength(1)
    const [applied] = receipt.applied
    expect(applied !== undefined && Expr.Applied.$is('Fact')(applied)).toBe(true)
    if (applied !== undefined && Expr.Applied.$is('Fact')(applied)) {
      expect(applied.source).toBe('abstract')
      expect(applied.outcome).toBe('true')
      expect(applied.value).toBe(true)
      expect(Option.isSome(applied.evidence)).toBe(true)
    }
    expect(receipt.leftAlone).toEqual([])
    const viaResidualize = Expr.residualize(label, {}, { facts })
    expect(Expr.reads(viaResidualize.expr)).toEqual(Option.some([]))
    expect(viaResidualize.receipt.assumptions).toEqual(receipt.assumptions)

    // On an invalid environment that StockModel rejects, authored and residual differ,
    // and the receipt's assumption explains why (StockModel rejects qty: -5).
    const invalidEnv = { qty: -5 }
    expect(Schema.is(StockModel)(invalidEnv)).toBe(false)
    expect(Expr.eval(label, invalidEnv)).toBe('Unavailable')
    expect(Expr.eval(residual, invalidEnv)).toBe('In stock')
  })

  it('drops the If to the else arm when the condition is proved False under Schema facts', () => {
    const label = Expr.when(Ord.lt(stockPath.qty, 0), { then: 'Negative', else: 'Positive' })
    const facts = Abstract.facts(StockModel)
    const { expr: residual, receipt } = Expr.specialize(label, {}, { facts })
    expect(Node.$is('Lit')(Path.nodeOf(residual))).toBe(true)
    expect(Expr.eval(residual, { qty: 1 })).toBe('Positive')
    expect(Expr.reads(residual)).toEqual(Option.some([]))
    expect(receipt.assumptions).toHaveLength(1)
    expect(receipt.applied).toHaveLength(1)
    if (receipt.applied[0] !== undefined && Expr.Applied.$is('Fact')(receipt.applied[0])) {
      expect(receipt.applied[0].outcome).toBe('false')
      expect(receipt.applied[0].value).toBe(false)
      expect(Option.isSome(receipt.applied[0].evidence)).toBe(true)
    }
    expect(Expr.judge(Ord.lt(stockPath.qty, 0), {}, { facts })).toMatchObject({
      _tag: 'Unknown',
      obligation: { value: { kind: 'unreplayed' } },
    })
  })

  it('keeps the If when the bound is 0..100', () => {
    const ZeroToHundred = Schema.Struct({
      qty: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
    })
    const $ = Path.from(ZeroToHundred)
    const label = Expr.when(Ord.gt($.qty, 0), { then: 'In stock', else: 'Unavailable' })
    const facts = Abstract.facts(ZeroToHundred)

    const { expr: residual, receipt } = Expr.specialize(label, {}, { facts })
    expect(Node.$is('If')(Path.nodeOf(residual))).toBe(true)
    expect(Expr.reads(residual)).toEqual(Option.some([['qty']]))
    expect(receipt.assumptions).toEqual([])
    expect(receipt.applied).toEqual([])
    expect(receipt.leftAlone.some(entry => entry.reason === 'fact-unknown')).toBe(true)
    expect(Verdict.isUnknown(Expr.judge(Ord.gt($.qty, 0), {}, { facts }))).toBe(true)
  })

  it('keeps the If when qty is NullOr', () => {
    const NullableStock = Schema.Struct({
      qty: Schema.NullOr(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 }))),
    })
    const $ = Path.from(NullableStock)
    const label = Expr.when(Ord.gt($.qty, 0), { then: 'In stock', else: 'Unavailable' })
    const facts = Abstract.facts(NullableStock)

    const { expr: residual, receipt } = Expr.specialize(label, {}, { facts })
    expect(Node.$is('If')(Path.nodeOf(residual))).toBe(true)
    expect(receipt.assumptions).toEqual([])
    expect(
      receipt.leftAlone.some(
        entry =>
          entry.reason === 'fact-unknown' &&
          Option.exists(entry.obligation, ob => ob.kind === 'refused'),
      ),
    ).toBe(true)
    expect(Expr.evalResult(residual, { qty: null })).toEqual(Result.succeed(null))
    expect(Expr.evalResult(residual, { qty: 5 })).toEqual(Result.succeed('In stock'))
    expect(Verdict.isUnknown(Expr.judge(Ord.gt($.qty, 0), {}, { facts }))).toBe(true)
  })

  it('keeps the If when the condition holds a custom operation that can refuse', () => {
    const risky = Operation.define({
      id: 'item20.risky',
      version: 1,
      args: [Schema.Int],
      returns: Schema.Boolean,
      nulls: 'strict',
    })
    const foreign = Operation.implementations(
      'item20',
      Operation.implement(risky, n => {
        if (n === 42) throw new Error('boom')
        return n > 10
      }),
    )
    const facts = Abstract.facts(StockModel)

    const direct = Expr.when(risky(stockPath.qty), { then: 'yes', else: 'no' })
    const directRes = Expr.specialize(direct, {}, { foreign, facts })
    expect(Node.$is('If')(Path.nodeOf(directRes.expr))).toBe(true)

    // Even beside a condition proved True, Bool.or cannot drop an operand that may refuse.
    const combined = Expr.when(Bool.or(Ord.gt(stockPath.qty, 0), risky(stockPath.qty)), {
      then: 'yes',
      else: 'no',
    })
    const combinedRes = Expr.specialize(combined, {}, { foreign, facts })
    expect(Node.$is('If')(Path.nodeOf(combinedRes.expr))).toBe(true)
    expect(combinedRes.receipt.leftAlone.some(entry => entry.reason === 'may-refuse')).toBe(true)

    // On qty = 42 where risky throws, both authored and residual refuse with 'failed'.
    const ref42 = Expr.evalResult(combined, { qty: 42 }, { foreign })
    const res42 = Expr.evalResult(combinedRes.expr, { qty: 42 }, { foreign })
    expect(Result.isFailure(ref42)).toBe(true)
    expect(sameAnswer(Result.merge(ref42), Result.merge(res42))).toBe(true)

    // On qty = 5 where risky returns false, both return 'yes'.
    expect(Expr.evalResult(combinedRes.expr, { qty: 5 }, { foreign })).toEqual(
      Result.succeed('yes'),
    )
    expect(
      Verdict.isUnknown(
        Expr.judge(Bool.or(Ord.gt(stockPath.qty, 0), risky(stockPath.qty)), {}, { foreign, facts }),
      ),
    ).toBe(true)
  })
})

describe('W12 item 20: Match, constants, branch narrowing, slices and foreign claims', () => {
  it('shrinks Match under Schema invariants for Case, Fallback, and Null scrutinees', () => {
    const OpenOnly = Schema.Struct({
      status: Schema.Literals(['open', 'closed']),
    }).pipe(Expr.refine($ => Eq.is($.status, 'open')))
    const $ = Path.from(OpenOnly)
    const facts = Abstract.facts(OpenOnly)

    const exhaustive = Expr.match($.status, { open: 'Active', closed: 'Done' })
    const res1 = Expr.specialize(exhaustive, {}, { facts })
    expect(Node.$is('Lit')(Path.nodeOf(res1.expr))).toBe(true)
    expect(Expr.eval(res1.expr, { status: 'open' })).toBe('Active')
    expect(res1.receipt.assumptions).toHaveLength(1)

    const fallback = Expr.matchOrElse($.status, { closed: 'Done' }, 'Other')
    const res2 = Expr.specialize(fallback, {}, { facts })
    expect(Node.$is('Lit')(Path.nodeOf(res2.expr))).toBe(true)
    expect(Expr.eval(res2.expr, { status: 'open' })).toBe('Other')

    // Two remaining non-matching values ('open' | 'pending') cannot fold to a constant,
    // so Match uses FactMatch.Fallback directly.
    const NotClosed = Schema.Struct({
      status: Schema.Literals(['open', 'pending', 'closed']),
    }).pipe(Expr.refine($ => Eq.isNot($.status, 'closed')))
    const $nc = Path.from(NotClosed)
    const ncFacts = Abstract.facts(NotClosed)
    const notClosedFallback = Expr.matchOrElse($nc.status, { closed: 'Done' }, 'Active')
    const resFallback = Expr.specialize(notClosedFallback, {}, { facts: ncFacts })
    expect(Node.$is('Lit')(Path.nodeOf(resFallback.expr))).toBe(true)
    expect(Expr.eval(resFallback.expr, { status: 'open' })).toBe('Active')
    expect(Expr.eval(resFallback.expr, { status: 'pending' })).toBe('Active')
    expect(
      resFallback.receipt.applied.some(
        a => Expr.Applied.$is('Fact')(a) && a.outcome === 'fallback',
      ),
    ).toBe(true)

    // Match over a path proven always null takes the fallback (or Lit(null) without one).
    const AlwaysNull = Schema.Struct({
      status: Schema.NullOr(Schema.Literals(['open', 'closed'])),
    }).pipe(Expr.refine($ => Opt.isNone($.status)))
    const $n = Path.from(AlwaysNull)
    const nullFacts = Abstract.facts(AlwaysNull)
    const withFallback = Expr.matchOrElse($n.status, { open: 1 }, 99)
    const resNull = Expr.specialize(withFallback, {}, { facts: nullFacts })
    expect(Node.$is('Lit')(Path.nodeOf(resNull.expr))).toBe(true)
    expect(Expr.eval(resNull.expr, { status: null })).toBe(99)
    expect(Expr.judge(Eq.is(withFallback, 99), {}, { facts: nullFacts })).toMatchObject({
      _tag: 'True',
    })
  })

  it('folds singleton numeric intervals and Zone zero-differences to literals', () => {
    const Pinned = Schema.Struct({
      five: Schema.Int.check(Schema.isBetween({ minimum: 5, maximum: 5 })),
      qty: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 })),
      maybeFive: Schema.NullOr(Schema.Int.check(Schema.isBetween({ minimum: 5, maximum: 5 }))),
    })
    const $ = Path.from(Pinned)
    const facts = Abstract.facts(Pinned)

    const sum = Expr.specialize(Num.add($.five, 3), {}, { facts })
    expect(Node.$is('Lit')(Path.nodeOf(sum.expr))).toBe(true)
    expect(Expr.eval(sum.expr, { five: 5, qty: 1, maybeFive: null })).toBe(8)
    expect(
      sum.receipt.applied.some(a => Expr.Applied.$is('Fact')(a) && a.outcome === 'constant'),
    ).toBe(true)

    // Zone knows qty - qty === 0 and qty * 0 === 0 (non-null, in safe range).
    const diff = Expr.specialize(Num.sub($.qty, $.qty), {}, { facts })
    expect(Node.$is('Lit')(Path.nodeOf(diff.expr))).toBe(true)
    expect(Expr.eval(diff.expr, { five: 5, qty: 42, maybeFive: null })).toBe(0)

    // Nullable singleton must NOT fold to 5.
    const nullable = Expr.specialize($.maybeFive, {}, { facts })
    expect(Node.$is('Path')(Path.nodeOf(nullable.expr))).toBe(true)
    expect(nullable.receipt.assumptions).toEqual([])
  })

  it('narrows facts inside unresolved If branches', () => {
    const Range = Schema.Struct({
      qty: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
    })
    const $ = Path.from(Range)
    const expr = Expr.when(Ord.gt($.qty, 10), {
      then: Expr.when(Ord.gt($.qty, 0), { then: 'big', else: 'unreachable' }),
      else: 'small',
    })
    const { expr: residual, receipt } = Expr.specialize(expr, {}, { facts: Abstract.facts(Range) })
    const node = Path.nodeOf(residual)
    expect(Node.$is('If')(node)).toBe(true)
    if (Node.$is('If')(node)) {
      expect(Node.$is('Lit')(node.then)).toBe(true)
      expect(node.then).toMatchObject({ value: 'big' })
    }
    expect(receipt.assumptions).toHaveLength(1)
    expect(Expr.eval(residual, { qty: 15 })).toBe('big')
    expect(Expr.eval(residual, { qty: 5 })).toBe('small')
    expect(Expr.eval(residual, { qty: 0 })).toBe('small')
  })

  it('orders priority fact sources so input-only proofs never assume state', () => {
    const State = Schema.Struct({
      balance: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1000 })),
    }).annotate({ identifier: 'State' })
    const Input = Schema.Struct({
      amount: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 500 })),
    }).annotate({ identifier: 'Input' })

    const inputFacts = Abstract.facts({ input: Input }, { scope: 'step-input' })
    const stateFacts = Abstract.facts(
      { state: State, input: Input },
      { scopes: { state: 'decoded', input: 'step-input' } },
    )

    const inputOnly = Expr.in({ state: State, input: Input }, ({ input }) =>
      Expr.when(Ord.gt(input.amount, 0), { then: 'valid', else: 'zero' }),
    )
    const resInput = Expr.specialize(inputOnly, {}, { facts: [inputFacts, stateFacts] })
    expect(Node.$is('Lit')(Path.nodeOf(resInput.expr))).toBe(true)
    expect(resInput.receipt.assumptions).toHaveLength(1)
    const [onlyAssumption] = resInput.receipt.assumptions
    expect(onlyAssumption !== undefined && Expr.Assumption.$is('Schema')(onlyAssumption)).toBe(true)
    if (onlyAssumption !== undefined && Expr.Assumption.$is('Schema')(onlyAssumption)) {
      expect(onlyAssumption.schema).toBe(Input)
      expect(onlyAssumption.scope).toBe('step-input')
    }

    const usesState = Expr.in({ state: State, input: Input }, ({ state }) =>
      Expr.when(Ord.gte(state.balance, 0), { then: 'ok', else: 'overdrawn' }),
    )
    const resState = Expr.specialize(usesState, {}, { facts: [inputFacts, stateFacts] })
    expect(Node.$is('Lit')(Path.nodeOf(resState.expr))).toBe(true)
    expect(
      resState.receipt.assumptions.some(
        a => Expr.Assumption.$is('Schema')(a) && a.schema === State && a.scope === 'decoded',
      ),
    ).toBe(true)
  })

  it('preserves relational invariants when partialEnv substitutes one side, and settles mixed partialEnv + facts', () => {
    const Account = Schema.Struct({
      balance: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10_000 })),
      reserved: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10_000 })),
    }).pipe(Expr.refine($ => Ord.lte($.reserved, $.balance)))
    const $ = Path.from(Account)
    const facts = Abstract.facts(Account)

    // Giving reserved = 50 must not lose the proof that balance >= reserved.
    const res = Expr.specialize(Ord.gte($.balance, $.reserved), { reserved: 50 }, { facts })
    expect(Node.$is('Lit')(Path.nodeOf(res.expr))).toBe(true)
    expect(Expr.eval(res.expr, { balance: 100, reserved: 50 })).toBe(true)
    expect(
      Verdict.isTrue(Expr.judge(Ord.gte($.balance, $.reserved), { reserved: 50 }, { facts })),
    ).toBe(true)

    // Mixed partialEnv + Schema facts: qty in 1..100, min = 0 -> qty > min is True.
    const WithMin = Schema.Struct({
      qty: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 })),
      min: Schema.Int,
    })
    const $m = Path.from(WithMin)
    const mFacts = Abstract.facts(WithMin)
    expect(Verdict.isTrue(Expr.judge(Ord.gt($m.qty, $m.min), { min: 0 }, { facts: mFacts }))).toBe(
      true,
    )
    const mixed = Expr.specialize(
      Expr.when(Ord.gt($m.qty, $m.min), { then: 'ok', else: 'low' }),
      { min: 0 },
      { facts: mFacts },
    )
    expect(Node.$is('Lit')(Path.nodeOf(mixed.expr))).toBe(true)
    expect(Expr.eval(mixed.expr, { qty: 1, min: 0 })).toBe('ok')
  })

  it('records foreign claim evidence (row 21) and T19 no-schema / unverified / missing-impl notes', () => {
    const addInt = Operation.define({
      id: 'item20.addInt',
      version: 1,
      args: [Schema.Int, Schema.Int],
      returns: Schema.Int,
      nulls: 'strict',
      claims: { identity: { value: 0, side: 'both' }, total: true },
    })
    const foreign = Operation.implementations(
      'item20-add',
      Operation.implement(addInt, (a, b) => a + b),
    )
    const attested = attestClaims(addInt.descriptor, foreign, {
      identity: [
        [0, 1],
        [5, 0],
        [2, 3],
      ],
      total: [
        [0, 1],
        [2, 3],
      ],
    })
    const evidence = Option.getOrThrow(attested.evidence)
    const verified = Expr.RewritePolicy.verified([evidence])

    // With Schema on operand: verified identity fires and records the bound evidence.
    const withSchema = addInt(0, stockPath.qty)
    const resVerified = Expr.specialize(withSchema, {}, { foreign, rewritePolicy: verified })
    expect(Node.$is('Path')(Path.nodeOf(resVerified.expr))).toBe(true)
    expect(resVerified.receipt.applied).toHaveLength(1)
    const [claim] = resVerified.receipt.applied
    expect(claim !== undefined && Expr.Applied.$is('Claim')(claim)).toBe(true)
    if (claim !== undefined && Expr.Applied.$is('Claim')(claim)) {
      expect(claim.operation).toBe(addInt.descriptor)
      expect(claim.claim).toBe('identity')
      expect(claim.assurance).toBe('tested')
      expect(claim.evidence).toEqual(Option.some(evidence))
    }

    // With trusted policy: assurance is 'claim' and evidence is Option.none().
    const resTrusted = Expr.specialize(
      withSchema,
      {},
      { foreign, rewritePolicy: Expr.RewritePolicy.trusted },
    )
    expect(Node.$is('Path')(Path.nodeOf(resTrusted.expr))).toBe(true)
    if (
      resTrusted.receipt.applied[0] !== undefined &&
      Expr.Applied.$is('Claim')(resTrusted.receipt.applied[0])
    ) {
      expect(resTrusted.receipt.applied[0].assurance).toBe('claim')
      expect(resTrusted.receipt.applied[0].evidence).toEqual(Option.none())
    }

    // T19: Path.of<T>() carries no Schema AST -> leftAlone reports 'no-schema'.
    const noSchemaPath = Path.of<{ readonly qty: number }>().qty
    const resNoSchema = Expr.specialize(
      addInt(0, noSchemaPath),
      {},
      { foreign, rewritePolicy: verified },
    )
    expect(Node.$is('Call')(Path.nodeOf(resNoSchema.expr))).toBe(true)
    expect(resNoSchema.receipt.leftAlone.some(entry => entry.reason === 'no-schema')).toBe(true)

    // Without rewritePolicy -> leftAlone reports 'unverified-claim'.
    const resUnverified = Expr.specialize(withSchema, {}, { foreign })
    expect(Node.$is('Call')(Path.nodeOf(resUnverified.expr))).toBe(true)
    expect(resUnverified.receipt.leftAlone.some(entry => entry.reason === 'unverified-claim')).toBe(
      true,
    )

    // Without implementation -> leftAlone reports 'missing-implementation'.
    const resMissing = Expr.specialize(withSchema, {}, {})
    expect(Node.$is('Call')(Path.nodeOf(resMissing.expr))).toBe(true)
    expect(
      resMissing.receipt.leftAlone.some(entry => entry.reason === 'missing-implementation'),
    ).toBe(true)

    // Total claim applied when dropping a foreign call inside absorbing Bool.and.
    const totalDrop = Expr.specialize(
      Bool.and(false, Ord.gt(addInt(stockPath.qty, 1), 0)),
      {},
      { foreign, rewritePolicy: verified },
    )
    expect(Node.$is('Lit')(Path.nodeOf(totalDrop.expr))).toBe(true)
    expect(
      totalDrop.receipt.applied.some(
        entry =>
          Expr.Applied.$is('Claim')(entry) &&
          entry.claim === 'total' &&
          entry.operation === addInt.descriptor &&
          Option.isSome(entry.evidence),
      ),
    ).toBe(true)
  })

  it('keys a specialized residual with Artifact.evidenceKey (C6 second consumer)', () => {
    const label = Expr.when(Ord.gt(stockPath.qty, 0), { then: 'In stock', else: 'Unavailable' })
    const facts = Abstract.facts(StockModel)
    const { receipt } = Expr.specialize(label, {}, { facts })
    const authoredHash = Effect.runSync(Artifact.fingerprint(label))
    const schemaAssumption = receipt.assumptions.find(Expr.Assumption.$is('Schema'))!
    const schemaHash = Effect.runSync(Artifact.schemaFingerprint(schemaAssumption.schema))

    const key1 = Effect.runSync(
      Artifact.evidenceKey({
        fingerprint: authoredHash,
        reader: { id: 'metakit/specialize', version: '1' },
        schemaFingerprint: schemaHash,
        assumptions: { scope: schemaAssumption.scope, partial: '{}' },
      }),
    )
    const OtherModel = Schema.Struct({
      qty: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
    })
    const otherSchemaHash = Effect.runSync(Artifact.schemaFingerprint(OtherModel))
    const key2 = Effect.runSync(
      Artifact.evidenceKey({
        fingerprint: authoredHash,
        reader: { id: 'metakit/specialize', version: '1' },
        schemaFingerprint: otherSchemaHash,
        assumptions: { scope: schemaAssumption.scope, partial: '{}' },
      }),
    )
    expect(Option.isSome(key1)).toBe(true)
    expect(Option.isSome(key2)).toBe(true)
    expect(key1).not.toEqual(key2)
  })

  it('decides single-candidate Eq.in after algebraic rewrite and isolates bound fold paths from root facts', () => {
    // Eq.in(qty, [0]) rewrites to Eq.equals(qty, 0), which facts (qty in 1..100) settle to false.
    const facts = Abstract.facts(StockModel)
    const impossible = Eq.in(stockPath.qty, [0])
    const res = Expr.specialize(impossible, {}, { facts })
    expect(Node.$is('Lit')(Path.nodeOf(res.expr))).toBe(true)
    expect(Expr.eval(res.expr, { qty: 10 })).toBe(false)
    expect(Expr.judge(impossible, {}, { facts })).toMatchObject({
      _tag: 'Unknown',
      obligation: { value: { kind: 'unreplayed' } },
    })

    // Fold body bound path `each.qty` (-50..50) must not be confused with root `qty` (1..100),
    // while an outer read of root `qty` inside the fold body still shrinks to true.
    const WithItems = Schema.Struct({
      qty: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 })),
      items: Schema.Array(
        Schema.Struct({
          qty: Schema.Int.check(Schema.isBetween({ minimum: -50, maximum: 50 })),
        }),
      ),
    })
    const $w = Path.from(WithItems)
    const wFacts = Abstract.facts(WithItems)
    const kept = Arr.keep($w.items, each => Bool.and(Ord.gt($w.qty, 0), Ord.gt(each.qty, 0)))
    const { expr: specialized } = Expr.specialize(kept, {}, { facts: wFacts })
    expect(
      Expr.eval(specialized, { qty: 5, items: [{ qty: -3 }, { qty: 0 }, { qty: 4 }] }),
    ).toEqual([{ qty: 4 }])
    const anyPositive = Arr.any($w.items, each => Ord.gt(each.qty, 0))
    expect(Verdict.isUnknown(Expr.judge(anyPositive, {}, { facts: wFacts }))).toBe(true)
  })

  it('records assume invariants, handles custom FactSources, prunes dropped-branch leftAlone, and settles Rows', () => {
    // Explicit assume invariant in Abstract.facts records Assumption.Invariant with scope 'invariant'.
    const OpenRange = Schema.Struct({
      qty: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
      extra: Schema.Int,
    })
    const $o = Path.from(OpenRange)
    const invExpr = Ord.gte($o.qty, 1)
    const assumedFacts = Abstract.facts(OpenRange, { assume: [invExpr] })
    const label = Expr.when(Ord.gt($o.qty, 0), {
      then: 'ok',
      else: Expr.opaque({ name: 'droppedOpaque', reads: [$o.extra] }, env => String(env.extra)),
    })
    const assumedRes = Expr.specialize(label, {}, { facts: assumedFacts })
    expect(Node.$is('Lit')(Path.nodeOf(assumedRes.expr))).toBe(true)
    expect(Expr.eval(assumedRes.expr, { qty: 1, extra: 0 })).toBe('ok')
    expect(
      assumedRes.receipt.assumptions.some(
        a => Expr.Assumption.$is('Invariant')(a) && a.scope === 'invariant',
      ),
    ).toBe(true)
    // Untaken else-branch opaque & missing-env entries must be pruned from leftAlone.
    expect(assumedRes.receipt.leftAlone).toEqual([])

    // Opaque term in a kept branch is reported in leftAlone with reason 'opaque'.
    const keptOpaque = Expr.when(Ord.gt($o.extra, 0), {
      then: Expr.opaque({ name: 'keptOpaque', reads: [$o.extra] }, env => String(env.extra)),
      else: 'none',
    })
    const keptOpaqueRes = Expr.specialize(keptOpaque, {}, {})
    expect(
      keptOpaqueRes.receipt.leftAlone.some(
        entry =>
          entry.reason === 'opaque' &&
          Option.exists(entry.obligation, ob => ob.kind === 'opaque' && ob.detail === 'keptOpaque'),
      ),
    ).toBe(true)

    // Custom FactSource: Unknown never shrinks and never adds its assumption; constant -0 normalizes to 0.
    const unknownSource: Expr.FactSource<typeof OpenRange.Type> = {
      source: 'custom-unknown',
      assumptions: [
        Expr.Assumption.External({
          source: 'custom-unknown',
          detail: 'unused assumption',
          condition: 'holds nowhere',
        }),
      ],
      decide: () =>
        Verdict.Unknown('cannot decide', Option.some({ kind: 'imprecise', detail: 'x' })),
    }
    const unchanged = Expr.specialize(Ord.gt($o.qty, 0), {}, { facts: unknownSource })
    expect(Node.$is('Call')(Path.nodeOf(unchanged.expr))).toBe(true)
    expect(unchanged.receipt.assumptions).toEqual([])
    expect(unchanged.receipt.applied).toEqual([])
    expect(unchanged.receipt.leftAlone.some(e => e.reason === 'fact-unknown')).toBe(true)

    const negZeroSource: Expr.FactSource<typeof OpenRange.Type> = {
      source: 'custom-neg0',
      assumptions: [
        Expr.Assumption.External({
          source: 'custom-neg0',
          detail: 'extra == -0',
          condition: 'holds when extra is zero',
        }),
      ],
      decide: () => Verdict.Unknown('not a predicate'),
      constant: node =>
        Node.$is('Path')(node) && node.segments[0] === 'extra'
          ? Option.some({ value: -0, evidence: Option.some(Verdict.Proved('concrete')) })
          : Option.none(),
    }
    const negZeroRes = Expr.specialize($o.extra, {}, { facts: negZeroSource })
    const zero = Path.nodeOf(negZeroRes.expr)
    expect(Node.$is('Lit')(zero)).toBe(true)
    if (Node.$is('Lit')(zero)) {
      expect(Object.is(zero.value, 0)).toBe(true)
    }
    expect(negZeroRes.receipt.assumptions).toHaveLength(1)

    // Match with FactMatch.Null without fallback folds to Lit(null); Fallback without fallback stays open.
    const AlwaysNullNoFallback = Schema.Struct({
      status: Schema.NullOr(Schema.Literals(['open', 'closed'])),
    }).pipe(Expr.refine($ => Opt.isNone($.status)))
    const $an = Path.from(AlwaysNullNoFallback)
    const anFacts = Abstract.facts(AlwaysNullNoFallback)
    const matchNoFallbackNode = Node.Match({
      on: Path.nodeOf($an.status),
      cases: [
        ['open', Node.Lit({ value: 1 })],
        ['closed', Node.Lit({ value: 2 })],
      ],
      otherwise: Option.none(),
    })
    const resNullNoFb = specializeNode(matchNoFallbackNode, {}, EMPTY_FOREIGN, undefined, anFacts)
    expect(Node.$is('Lit')(resNullNoFb.node)).toBe(true)
    expect(evalNode(resNullNoFb.node, { status: null })).toBeNull()

    const NotClosedNoFb = Schema.Struct({
      status: Schema.Literals(['open', 'pending', 'closed']),
    }).pipe(Expr.refine($ => Eq.isNot($.status, 'closed')))
    const $ncn = Path.from(NotClosedNoFb)
    const ncnFacts = Abstract.facts(NotClosedNoFb)
    const openMatchNode = Node.Match({
      on: Path.nodeOf($ncn.status),
      cases: [['closed', Node.Lit({ value: 1 })]],
      otherwise: Option.none(),
    })
    // Without fallback, Fallback must NOT fold (unmatched would refuse).
    const noFallbackMatch = specializeNode(openMatchNode, {}, EMPTY_FOREIGN, undefined, ncnFacts)
    expect(Node.$is('Match')(noFallbackMatch.node)).toBe(true)

    // Custom FactSource deciding an open Arr.any fold settles both specialize and judge.
    const ListEnv = Schema.Struct({ xs: Schema.Array(Schema.Int) })
    const $l = Path.from(ListEnv)
    const anyPos = Arr.any($l.xs, x => Ord.gt(x, 0))
    const rowsFacts: Expr.FactSource<typeof ListEnv.Type> = {
      source: 'custom-rows',
      evidence: Verdict.Proved('solver'),
      assumptions: [
        Expr.Assumption.External({
          source: 'custom-rows',
          detail: 'xs contains a positive integer',
          condition: 'holds on non-empty positive lists',
        }),
      ],
      decide: node =>
        Node.$is('Rows')(node) && node.fold.id === 'any'
          ? Verdict.True(Option.some(Verdict.Proved('solver')))
          : Verdict.Unknown('not a rows node'),
    }
    const rowsRes = Expr.specialize(anyPos, {}, { facts: rowsFacts })
    expect(Node.$is('Lit')(Path.nodeOf(rowsRes.expr))).toBe(true)
    expect(Expr.eval(rowsRes.expr, { xs: [1] })).toBe(true)
    expect(rowsRes.receipt.assumptions).toHaveLength(1)
    expect(Verdict.isTrue(Expr.judge(anyPos, {}, { facts: rowsFacts }))).toBe(true)
  })
})

describe('W12 item 20: seeded soundness property', () => {
  const mulberry32 = (seed: number) => {
    let state = seed
    return () => {
      state = (state + 0x6d2b79f5) | 0
      let t = Math.imul(state ^ (state >>> 15), 1 | state)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
  }

  it('agrees with reference evaluation on every Schema-valid completion and names the Schema whenever invalid completions differ', () => {
    const rng = mulberry32(20261206)
    const pick = <A>(pool: ReadonlyArray<A>): A => pool[Math.floor(rng() * pool.length)]!

    const schemaSpecs = [
      {
        name: 'positive-bounded',
        schema: Schema.Struct({
          qty: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 })),
          limit: Schema.Int.check(Schema.isBetween({ minimum: 10, maximum: 50 })),
          opt: Schema.NullOr(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 }))),
          status: Schema.Literals(['open', 'closed']),
          tag: Text.schema,
          flag: Schema.Boolean,
          pin: Schema.Int.check(Schema.isBetween({ minimum: 7, maximum: 7 })),
        }),
        valid: () => ({
          qty: pick([1, 2, 10, 50, 100]),
          limit: pick([10, 25, 50]),
          opt: pick([null, 1, 50, 100]),
          status: pick(['open', 'closed'] as const),
          tag: pick(['', 'a', 'hello']),
          flag: pick([true, false]),
          pin: 7,
        }),
        invalid: () =>
          pick([
            { qty: -5, limit: 20, opt: 1, status: 'open' as const, tag: 'a', flag: true, pin: 7 },
            { qty: 0, limit: 20, opt: 1, status: 'open' as const, tag: 'a', flag: true, pin: 7 },
            { qty: 101, limit: 20, opt: 1, status: 'open' as const, tag: 'a', flag: true, pin: 7 },
            { qty: 5, limit: 0, opt: 1, status: 'open' as const, tag: 'a', flag: true, pin: 7 },
            { qty: 5, limit: 20, opt: 1, status: 'open' as const, tag: 'a', flag: true, pin: 99 },
          ]),
      },
      {
        name: 'refined-invariant',
        schema: Schema.Struct({
          qty: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
          limit: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
          opt: Schema.NullOr(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10 }))),
          status: Schema.Literals(['open', 'pending', 'closed']),
          tag: Text.schema,
          flag: Schema.Boolean,
          pin: Schema.Int.check(Schema.isBetween({ minimum: 3, maximum: 3 })),
        }).pipe(Expr.refine($ => Expr.all(Ord.lte($.qty, $.limit), Eq.isNot($.status, 'closed')))),
        valid: () => {
          const limit = pick([0, 10, 50, 100])
          const qty = pick([0, Math.min(5, limit), limit])
          return {
            qty,
            limit,
            opt: pick([null, 1, 10]),
            status: pick(['open', 'pending'] as const),
            tag: pick(['', 'ok']),
            flag: pick([true, false]),
            pin: 3,
          }
        },
        invalid: () =>
          pick([
            { qty: 80, limit: 10, opt: 1, status: 'open' as const, tag: 'ok', flag: true, pin: 3 },
            { qty: 5, limit: 10, opt: 1, status: 'closed' as const, tag: 'ok', flag: true, pin: 3 },
            { qty: -1, limit: 10, opt: 1, status: 'open' as const, tag: 'ok', flag: true, pin: 3 },
          ]),
      },
    ] as const

    const risky = Operation.define({
      id: 'item20.propRisky',
      version: 1,
      args: [Schema.Int],
      returns: Schema.Boolean,
      nulls: 'strict',
    })
    const foreign = Operation.implementations(
      'item20-prop',
      Operation.implement(risky, n => {
        if (n === 50) throw new Error('fifty')
        return n > 5
      }),
    )

    let validChecks = 0
    let invalidDifferWithAssumption = 0
    let shrunkByTrue = 0
    let shrunkByFalse = 0
    let shrunkByCase = 0
    let shrunkByConstant = 0
    let stayedOpen = 0
    const failures: Array<string> = []

    for (const spec of schemaSpecs) {
      type E = typeof spec.schema.Type
      const $ = Path.from(spec.schema)
      const facts = Abstract.facts(spec.schema)

      const numTerm = (): Expr.Expr<E, number | null> =>
        pick([
          $.qty,
          $.limit,
          $.opt,
          $.pin,
          Num.add($.qty, 1),
          Num.sub($.limit, $.qty),
          Num.sub($.qty, $.qty),
          Num.add($.pin, 2),
          Opt.getOrElse($.opt, $.qty),
        ])

      const predTerm = (depth: number): Expr.Expr<E, boolean | null> => {
        if (depth <= 0) {
          return pick([
            Ord.gt($.qty, 0),
            Ord.lt($.qty, 0),
            Ord.lte($.qty, $.limit),
            Ord.gt($.qty, 50),
            Ord.gt($.opt, 0),
            Ord.gte(Num.sub($.limit, $.qty), 0),
            Eq.is($.status, 'open'),
            Eq.is($.status, 'closed'),
            Eq.is($.pin, 7),
            Opt.isNone($.qty),
            Opt.isSome($.qty),
            Opt.isNone($.opt),
            $.flag,
            risky($.qty),
          ])
        }
        return pick([
          () => Bool.and(predTerm(depth - 1), predTerm(depth - 1)),
          () => Bool.or(predTerm(depth - 1), predTerm(depth - 1)),
          () => Bool.not(predTerm(depth - 1)),
          () => Ord.gt(numTerm(), pick([-1, 0, 5, 100])),
          () => Expr.when(predTerm(0), { then: predTerm(depth - 1), else: predTerm(depth - 1) }),
        ])()
      }

      const valueTerm = (): readonly [
        Expr.Expr<E, unknown>,
        Option.Option<Expr.Expr<E, boolean | null>>,
      ] =>
        pick([
          () => {
            const p = predTerm(1)
            return [p, Option.some(p)] as const
          },
          () => [Expr.when(predTerm(1), { then: 'yes', else: 'no' }), Option.none()] as const,
          () =>
            [
              Expr.when(Ord.gt($.qty, 10), {
                then: Expr.when(Ord.gt($.qty, 0), { then: numTerm(), else: -1 }),
                else: 0,
              }),
              Option.none(),
            ] as const,
          () =>
            [
              Expr.matchOrElse($.status, { open: numTerm(), closed: -1 }, 0),
              Option.none(),
            ] as const,
          () => [Expr.matchOrElse($.status, { closed: 'done' }, 'active'), Option.none()] as const,
          () => [numTerm(), Option.none()] as const,
        ])()

      const partialOf = (sample: E, mask: number): Expr.PartialEnv<E> => ({
        ...(mask & 1 ? { qty: sample.qty } : {}),
        ...(mask & 2 ? { limit: sample.limit } : {}),
        ...(mask & 4 ? { opt: sample.opt } : {}),
        ...(mask & 8 ? { status: sample.status } : {}),
        ...(mask & 16 ? { tag: sample.tag } : {}),
        ...(mask & 32 ? { flag: sample.flag } : {}),
        ...(mask & 64 ? { pin: sample.pin } : {}),
      })

      for (let i = 0; i < 300; i++) {
        const [expr, asPred] = valueTerm()
        const sample = spec.valid()
        const mask = Math.floor(rng() * 128)
        const partial = partialOf(sample, mask)

        const { expr: residual, receipt } = Expr.specialize(expr, partial, { foreign, facts })
        for (const a of receipt.applied) {
          if (Expr.Applied.$is('Fact')(a)) {
            if (a.outcome === 'true') shrunkByTrue++
            else if (a.outcome === 'false') shrunkByFalse++
            else if (a.outcome === 'case' || a.outcome === 'fallback' || a.outcome === 'null')
              shrunkByCase++
            else if (a.outcome === 'constant') shrunkByConstant++
          }
        }
        if (!Node.$is('Lit')(Path.nodeOf(residual))) stayedOpen++

        // Check against 5 Schema-valid completions matching partialEnv.
        for (let c = 0; c < 5; c++) {
          const completion: E = { ...spec.valid(), ...partial }
          if (!Schema.is(spec.schema)(completion)) continue
          validChecks++
          const expected = Result.merge(Expr.evalResult(expr, completion, { foreign }))
          const actual = Result.merge(Expr.evalResult(residual, completion, { foreign }))
          if (!sameAnswer(expected, actual)) {
            failures.push(
              `[${spec.name} #${i}] ${Expr.show(expr)} => ${Expr.show(residual)}\n${inspect({ partial, completion, expected, actual })}`,
            )
          }
          if (Option.isSome(asPred)) {
            const verdict = Expr.judge(asPred.value, partial, { foreign, facts })
            const judgeOk = Verdict.match(verdict, {
              True: () => expected === true,
              False: ({ witness }) =>
                Option.match(witness, {
                  onNone: () => expected === false || expected === null,
                  onSome: refusal => Node.isRefusal(expected) && sameAnswer(refusal, expected),
                }),
              Unknown: () => true,
            })
            if (!judgeOk) {
              failures.push(
                `[judge ${spec.name} #${i}] ${Expr.show(asPred.value)}\n${inspect({ partial, completion, verdict, expected })}`,
              )
            }
          }
        }

        // Check Schema-invalid completions: if residual differs from authored on a
        // completion that violates spec.schema, the receipt must carry the Schema assumption.
        for (let b = 0; b < 3; b++) {
          const bad: E = { ...spec.invalid(), ...partial }
          if (!Schema.is(spec.schema)(bad)) {
            const expected = Result.merge(Expr.evalResult(expr, bad, { foreign }))
            const actual = Result.merge(Expr.evalResult(residual, bad, { foreign }))
            if (!sameAnswer(expected, actual)) {
              const namesSchema = receipt.assumptions.some(
                a => Expr.Assumption.$is('Schema')(a) && a.schema === spec.schema,
              )
              if (namesSchema) {
                invalidDifferWithAssumption++
              } else if (receipt.applied.some(Expr.Applied.$is('Fact'))) {
                failures.push(
                  `[missing assumption ${spec.name} #${i}] ${Expr.show(expr)} => ${Expr.show(residual)}`,
                )
              }
            }
          }
        }
      }
    }

    expect(failures.slice(0, 5), `${failures.length} soundness failures`).toEqual([])
    expect(validChecks).toBeGreaterThan(1000)
    expect(shrunkByTrue).toBeGreaterThan(20)
    expect(shrunkByFalse).toBeGreaterThan(10)
    expect(shrunkByCase).toBeGreaterThan(10)
    expect(shrunkByConstant).toBeGreaterThan(10)
    expect(stayedOpen).toBeGreaterThan(20)
    expect(invalidDifferWithAssumption).toBeGreaterThan(10)
  })
})

describe('core review H8: Arr.sum agrees with Num.add on unsafe integers and mixed float overflow', () => {
  const Nums = Schema.Struct({ xs: Schema.Array(Schema.Number) })
  const $ = Path.from(Nums)
  const sum = Arr.sum($.xs, x => x)
  const MAX = Number.MAX_SAFE_INTEGER

  it('refuses unsafe integer elements past ±(2^53−1)', () => {
    const pos = Expr.evalResult(sum, { xs: [MAX + 1, 1] })
    expect(pos).toMatchObject({
      _tag: 'Failure',
      failure: { reason: 'unsafe-integer', at: 'rows.sum' },
    })

    const neg = Expr.evalResult(sum, { xs: [-(MAX + 1), -1] })
    expect(neg).toMatchObject({
      _tag: 'Failure',
      failure: { reason: 'unsafe-integer', at: 'rows.sum' },
    })

    // Unsafe operands that cancel back into safe range still refuse, matching Num.add.
    const canceled = Expr.evalResult(sum, { xs: [MAX + 1, -(MAX + 1)] })
    expect(canceled).toMatchObject({
      _tag: 'Failure',
      failure: { reason: 'unsafe-integer', at: 'rows.sum' },
    })
    // Every running total is safe in this order. Only the operand itself can fail.
    const backInRange = Expr.evalResult(sum, { xs: [-1, MAX + 1] })
    expect(backInRange).toMatchObject({
      _tag: 'Failure',
      failure: { reason: 'unsafe-integer', at: 'rows.sum' },
    })
    expect(Expr.evalResult(Num.add(MAX + 1, -1), {})).toMatchObject({
      _tag: 'Failure',
      failure: { reason: 'unsafe-integer', at: 'num.add' },
    })
  })

  it('refuses mixed integer + float sums that overflow into unsafe integers', () => {
    const mixed = Expr.evalResult(sum, { xs: [MAX, 0.5, 0.5] })
    const numAdd = Expr.evalResult(Num.add(Num.add(MAX, 0.5), 0.5), {})
    expect(mixed).toMatchObject({
      _tag: 'Failure',
      failure: { reason: 'unsafe-integer', at: 'rows.sum' },
    })
    expect(numAdd).toMatchObject({
      _tag: 'Failure',
      failure: { reason: 'unsafe-integer', at: 'num.add' },
    })

    const negMixed = Expr.evalResult(sum, { xs: [-MAX, -0.5, -0.5] })
    expect(negMixed).toMatchObject({
      _tag: 'Failure',
      failure: { reason: 'unsafe-integer', at: 'rows.sum' },
    })
  })

  it('keeps exact safe integer sums and finite fractional sums', () => {
    expect(Expr.evalResult(sum, { xs: [MAX, -1, 1] })).toEqual(Result.succeed(MAX))
    expect(Expr.evalResult(sum, { xs: [MAX, 1] })).toMatchObject({
      _tag: 'Failure',
      failure: { reason: 'unsafe-integer', at: 'rows.sum' },
    })
    expect(Expr.evalResult(sum, { xs: [1, 2.5, 3] })).toEqual(Result.succeed(6.5))
    expect(Expr.evalResult(sum, { xs: [] })).toEqual(Result.succeed(0))
  })
})
