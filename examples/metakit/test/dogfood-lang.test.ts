import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Effect, Option, Result, Schema, pipe } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Ord, Path, Verdict } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Build from '@doeixd/metakit/build'
import * as Compile from '@doeixd/metakit/compile'
import * as Conformance from '@doeixd/metakit/conformance'
import * as Inspect from '@doeixd/metakit/inspect'
import * as Kit from '@doeixd/metakit/kit'
import * as Language from '@doeixd/metakit/language'
import * as LanguageSql from '@doeixd/metakit/language/sql'
import * as Node from '@doeixd/metakit/node'
import * as Operation from '@doeixd/metakit/operation'
import { lowerings } from '@doeixd/metakit/operation/sql'
import { LowerUnsupportedError, Pass, Pipeline } from '@doeixd/metakit/pass'
import { Law } from '@doeixd/metakit/pass/laws'
import * as Prove from '@doeixd/metakit/prove'
import * as Sql from '@doeixd/metakit/sql'
import * as Syntax from '@doeixd/metakit/syntax'
import * as Tooling from '@doeixd/metakit/tooling'
import * as ToolingVerify from '@doeixd/metakit/tooling/verify'
import {
  $parcel,
  BrowserShippingLanguage,
  HandlingFlags,
  Parcel,
  RateCents,
  RateLanguage,
  Shipping,
  ShippingDefinitions,
  ShippingLanguage,
  ShippingRefs,
  annotateNodePass,
  buildRateFloorExpr,
  capRate,
  clampRate,
  combinedFlagsExpr,
  emitRateJsPass,
  evalRateIr,
  expandedExpressTotalExpr,
  expressFee,
  expressFeeFn,
  expressTotalExpr,
  foldCapRate,
  foldMergeFlags,
  hasForeignCallFact,
  hasFragileOrSigExpr,
  highPriorityParcelExpr,
  higherRate,
  higherScore,
  lowerToRateIrPass,
  meetsStandardFloorExpr,
  mergeFlags,
  rateWithinCapInvariant,
  shippingEvalPipeline,
  shippingFront,
  shippingImpls,
  shippingPgLowerings,
  shippingSqlLowerings,
  shippingSqliteLowerings,
  totalRateExpr,
  zoneMultiplier,
  zonedRateExpr,
} from '../src/dogfood-lang/index.js'

const sampleParcels: ReadonlyArray<Parcel> = [
  {
    id: 'p-1',
    weightGrams: 500,
    zone: 1,
    baseRateCents: 1_200,
    surchargeCents: 300,
    riskScore: 20,
    handlingFlags: 1,
  },
  {
    id: 'p-2',
    weightGrams: 2_500,
    zone: 3,
    baseRateCents: 4_000,
    surchargeCents: 2_000,
    riskScore: 80,
    handlingFlags: 9,
  },
  {
    id: 'p-3',
    weightGrams: 12_000,
    zone: 5,
    baseRateCents: 200_000,
    surchargeCents: 150_000,
    riskScore: 65,
    handlingFlags: 12,
  },
  {
    id: 'p-4',
    weightGrams: 40_000,
    zone: 4,
    baseRateCents: 350_000,
    surchargeCents: 200_000,
    riskScore: 95,
    handlingFlags: 15,
  },
]

const snakeColumn = (segments: ReadonlyArray<string>) =>
  segments
    .join('_')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()

const evalNodeToAnswer = (node: Node.Node, parcel: Parcel) =>
  Result.match(
    Expr.evalResult(Expr.fromNode<Parcel, unknown>(node), parcel, { foreign: shippingImpls }),
    {
      onSuccess: value => value,
      onFailure: refusal => `refused:${refusal.reason}`,
    },
  )

describe('W11 Cold Build 8 — Custom Language (Shipping DSL)', () => {
  describe('1. Operations, Language Composition, Syntax Combinators, and Low-Level Build/Node', () => {
    it('evaluates custom primitive, generic, derived, expanded, and pipeable expressions via Expr.evalResult', () => {
      const p1 = sampleParcels[0]!
      const p2 = sampleParcels[1]!
      const p3 = sampleParcels[2]!
      const p4 = sampleParcels[3]!

      // capRate + clampRate(250_000)
      expect(
        Result.getOrThrow(Expr.evalResult(totalRateExpr, p1, { foreign: shippingImpls })),
      ).toBe(1_500)
      expect(
        Result.getOrThrow(Expr.evalResult(totalRateExpr, p3, { foreign: shippingImpls })),
      ).toBe(250_000)

      // Syntax.dual with self: 1 (zone piped into zoneMultiplier)
      expect(
        Result.getOrThrow(Expr.evalResult(zonedRateExpr, p2, { foreign: shippingImpls })),
      ).toBe(12_000)
      expect(
        Result.getOrThrow(Expr.evalResult(zonedRateExpr, p3, { foreign: shippingImpls })),
      ).toBe(500_000)

      // mergeFlags
      expect(
        Result.getOrThrow(Expr.evalResult(combinedFlagsExpr, p3, { foreign: shippingImpls })),
      ).toBe(13)

      // Derived operation (expressFee) vs Operation.expandDerived agree on all parcels
      for (const p of sampleParcels) {
        const direct = Result.getOrThrow(
          Expr.evalResult(expressTotalExpr, p, { foreign: shippingImpls }),
        )
        const expanded = Result.getOrThrow(Expr.evalResult(expandedExpressTotalExpr, p))
        expect(direct).toBe(expanded)
      }
      expect(
        Result.getOrThrow(Expr.evalResult(expressTotalExpr, p4, { foreign: shippingImpls })),
      ).toBe(500_000)

      // Derived operation enforces Fn.where precondition (surcharge <= base)
      const violated = Expr.evalResult(expressFee(1_000, 2_000), {}, { foreign: shippingImpls })
      expect(Result.isFailure(violated)).toBe(true)

      // Generic higherRate vs higherScore
      expect(
        Result.getOrThrow(Expr.evalResult(highPriorityParcelExpr, p1, { foreign: shippingImpls })),
      ).toBe(false)
      expect(
        Result.getOrThrow(Expr.evalResult(highPriorityParcelExpr, p2, { foreign: shippingImpls })),
      ).toBe(true)
    })

    it('validates operations, checks Language.complete / compose / restrict / describe / readiness', () => {
      // Operation.validate rejects an identity outside the argument Schema
      const badIdentityOp = Operation.define({
        id: 'shipping.badIdentity',
        args: [RateCents, RateCents],
        returns: RateCents,
        claims: { identity: { value: -5, side: 'both' } },
      })
      expect(() => Operation.validate(badIdentityOp)).toThrow()

      // Operation.describe & compare (Option.none() when equal, Option.some(diff) when different)
      const capDesc = Operation.describe(capRate)
      expect(capDesc.id).toBe('shipping.capRate')
      expect(capDesc.version).toBe(1)
      expect(Option.isNone(Operation.compare(capDesc, capDesc))).toBe(true)
      expect(Option.isSome(Operation.compare(capDesc, Operation.describe(mergeFlags)))).toBe(true)

      // Language.complete rejects an incomplete table at compile time and runtime
      const partialImpls = Operation.implementations(
        'partial',
        Operation.implement(capRate, (a, b) => Math.min(500_000, a + b)),
      )
      expect(() =>
        // @ts-expect-error incomplete implementation table misses required shipping operations
        Language.complete(ShippingLanguage, partialImpls),
      ).toThrow(/shipping\.mergeFlags/)

      // Language.compose throws LanguageConflictError on duplicate family/op conflict
      const conflictRate = Operation.define({
        id: 'shipping.capRate',
        args: [RateCents, RateCents],
        returns: RateCents,
        claims: { total: true },
      })
      const ConflictingLanguage = Language.make({ rate: { capRate: conflictRate } })
      expect(() => Language.compose(RateLanguage, ConflictingLanguage)).toThrow(
        Language.LanguageConflictError,
      )

      // Language.restrict & Language.describe
      const fullDesc = Language.describe(ShippingLanguage)
      const browserDesc = Language.describe(BrowserShippingLanguage)
      expect(fullDesc.length).toBeGreaterThan(browserDesc.length)
      expect(browserDesc.map(d => `${d.id}@${d.version}`)).toContain('shipping.capRate@1')
      expect(browserDesc.map(d => `${d.id}@${d.version}`)).toContain('shipping.mergeFlags@1')

      // Language.readiness across portable, js, sql, z3, and safeIntK3
      const portableRep = Language.readiness(totalRateExpr, { _tag: 'portable' })
      expect(portableRep.portable).toBe(true)
      expect(portableRep.supported).toBe(true)

      const jsRep = Language.readiness(totalRateExpr, { _tag: 'js', foreign: shippingImpls })
      expect(jsRep.supported).toBe(true)

      const sqlRep = Language.readiness(totalRateExpr, {
        _tag: 'sql',
        dialect: 'postgres',
        lowerings: shippingPgLowerings,
      })
      expect(sqlRep.supported).toBe(true)

      const z3Rep = Language.readiness(totalRateExpr, { _tag: 'z3' })
      expect(z3Rep.supported).toBe(false)

      const k3Rep = Language.readiness(totalRateExpr, Language.safeIntK3)
      expect(k3Rep.supported).toBe(false)

      // Expanded derived expression is pure core ops -> ready in safeIntK3
      const expandedK3 = Language.readiness(expandedExpressTotalExpr, Language.safeIntK3)
      expect(expandedK3.supported).toBe(true)
    })

    it('constructs and evaluates low-level nodes via @doeixd/metakit/build and @doeixd/metakit/node', () => {
      const floorExpr = buildRateFloorExpr(5_000)
      expect(Build.isExpr(floorExpr)).toBe(true)

      const node = Build.toNode(floorExpr)
      expect(Node.$is('Call')(node)).toBe(true)
      expect(Node.key(node)).toBeTruthy()
      expect(Node.wellFormed('shipping-ok')).toBe('shipping-ok')
      expect(Node.holdsNul(['shipping-ok'])).toBe(false)
      expect(Node.holdsNul(['bad\0text'])).toBe(true)
      expect(Node.isForeign(capRate.descriptor)).toBe(true)
      expect(Node.foreignName(capRate.descriptor)).toBe('shipping.capRate@1')

      // evalNode, settleNode, judgeNode, residualizeNode, readsOfNode
      expect(Build.evalNode(node, sampleParcels[0]!, shippingImpls)).toBe(false)
      expect(Build.evalNode(node, sampleParcels[1]!, shippingImpls)).toBe(true)

      const settledKnown = Build.settleNode(node, sampleParcels[1]!, shippingImpls)
      expect(settledKnown._tag).toBe('Known')
      const settledOpen = Build.settleNode(node, {}, shippingImpls)
      expect(settledOpen._tag).toBe('Open')

      const verdictOpen = Build.judgeNode(node, {}, shippingImpls)
      expect(Verdict.isUnknown(verdictOpen)).toBe(true)
      const verdictKnown = Build.judgeNode(node, sampleParcels[1]!, shippingImpls)
      expect(Verdict.isTrue(verdictKnown)).toBe(true)

      const residual = Build.residualizeNode(node, { baseRateCents: 4_000 }, shippingImpls)
      const reads = Build.readsOfNode(residual)
      expect(Option.isSome(reads)).toBe(true)
      if (Option.isSome(reads)) {
        expect(reads.value).toEqual([['surchargeCents']])
      }

      // Build.attestClaims with explicit sample tuples
      const attested = Build.attestClaims(capRate.descriptor, shippingImpls, {
        commutative: [
          [100, 200],
          [0, 500],
          [400_000, 200_000],
        ],
        associative: [[[100, 200], 300]],
        identity: [[0, 100]],
        absorbing: [[500_000, 100]],
        // Each argument it rises in is moved once.
        monotone: [
          [[100, 200], 0, 300],
          [[100, 200], 1, 300],
        ],
        total: [
          [0, 0],
          [100, 200],
          [400_000, 200_000],
        ],
      })
      expect(attested.results.length).toBeGreaterThan(0)
      expect(attested.results.every(r => r._tag === 'Held')).toBe(true)

      // Build.Facts.cannotRefuse on integer literal vs foreign call
      expect(Build.Facts.cannotRefuse(Node.Lit({ value: 42 }))).toBe(true)
    })
  })

  describe('2. Conformance & Syntax.testLanguage', () => {
    it('verifies all operation laws, catches false claims, and passes Syntax.testLanguage', async () => {
      const capRep = Conformance.checkOperation(capRate, shippingImpls)
      const flagsRep = Conformance.checkOperation(mergeFlags, shippingImpls)
      const zoneRep = Conformance.checkOperation(zoneMultiplier, shippingImpls)
      const higherRateRep = Conformance.checkOperation(higherRate, shippingImpls)
      const higherScoreRep = Conformance.checkOperation(higherScore, shippingImpls)
      const expressRep = Conformance.checkOperation(expressFee, shippingImpls)

      expect(capRep.ok).toBe(true)
      expect(flagsRep.ok).toBe(true)
      expect(zoneRep.ok).toBe(true)
      expect(higherRateRep.ok).toBe(true)
      expect(higherScoreRep.ok).toBe(true)
      expect(expressRep.ok).toBe(true)

      // A false claim (claiming XOR is idempotent) must fail Conformance.checkOperation
      const brokenOp = Operation.define({
        id: 'shipping.brokenXor',
        args: [HandlingFlags, HandlingFlags],
        returns: HandlingFlags,
        claims: { idempotent: true },
      })
      const brokenImpls = Operation.implementations(
        'broken-js',
        Operation.implement(brokenOp, (a, b) => a ^ b),
      )
      const brokenRep = Conformance.checkOperation(brokenOp, brokenImpls)
      expect(brokenRep.ok).toBe(false)
      expect(brokenRep.failures.length).toBeGreaterThan(0)

      // Conformance.lawObligations lists declared law obligations for the language
      const obligations = Conformance.lawObligations(ShippingLanguage, [shippingImpls])
      expect(obligations.length).toBeGreaterThan(0)

      // Conformance.checkResidualizeSoundness on expanded derived expression
      const residRep = Conformance.checkResidualizeSoundness(
        expandedExpressTotalExpr,
        Parcel,
        p => ({ baseRateCents: p.baseRateCents }),
        { seed: 42 },
      )
      expect(residRep.ok).toBe(true)

      // Syntax.testCase (with explicit Syntax.LanguageTestCase spec) + Syntax.testLanguage
      const rateCaseSpec: Syntax.LanguageTestCase<
        { readonly parcel: typeof Parcel },
        typeof RateCents
      > = {
        name: 'parcel-total-rate',
        env: { parcel: Parcel },
        result: RateCents,
        expr: Expr.in({ parcel: Parcel }, ({ parcel }) =>
          pipe(
            parcel.baseRateCents,
            Shipping.rate.capRate(parcel.surchargeCents),
            clampRate(250_000),
          ),
        ),
        samples: sampleParcels.map(parcel => ({ parcel })),
      }
      const rateCase = Syntax.testCase(rateCaseSpec)

      const flagsCase = Syntax.testCase({
        name: 'parcel-combined-flags',
        env: { parcel: Parcel },
        result: HandlingFlags,
        expr: Expr.in({ parcel: Parcel }, ({ parcel }) =>
          pipe(parcel.handlingFlags, Shipping.handling.mergeFlags(1)),
        ),
        samples: sampleParcels.map(parcel => ({ parcel })),
      })

      const langReport = await Effect.runPromise(
        Syntax.testLanguage({
          language: ShippingLanguage,
          foreign: shippingImpls,
          lowerings: shippingSqlLowerings,
          dialects: ['sqlite', 'postgres'],
          cases: [rateCase, flagsCase],
        }),
      )
      expect(langReport.passed).toBe(true)
      expect(langReport.failures).toEqual([])
      expect(
        langReport.cases.every(c => c.jsReady && c.sqlReady.sqlite && c.sqlReady.postgres),
      ).toBe(true)
    })
  })

  describe('3. Custom Lowering Passes & Pass Laws (/pass, /pass/laws)', () => {
    it('verifies Law.same, Law.sound, Law.runs, Law.prints, and Law.trace', async () => {
      const p1 = sampleParcels[0]!

      // 1. Law.same on foldCapRate (including out-of-range literals -1 and 500_001)
      const capTerms = [0, 500, 250_000, 500_000, 500_001, -1].flatMap(a =>
        [0, 1_000, 300_000].map(b => Path.nodeOf(capRate(a, b))),
      )
      const capSame = Law.same({
        pass: foldCapRate,
        cases: capTerms.map(input => ({ input, envs: [p1] })),
        evaluateInput: evalNodeToAnswer,
        evaluateOutput: evalNodeToAnswer,
      })
      expect(Result.isSuccess(capSame)).toBe(true)
      if (Result.isSuccess(capSame)) {
        expect(capSame.success.checked).toBe(capTerms.length)
        expect(capSame.success.declined).toBe(0)
      }

      // 1b. Law.same on foldMergeFlags (including out-of-range literals -1 and 16)
      const flagTerms = [0, 1, 8, 15, 16, -1].flatMap(a =>
        [0, 2, 15].map(b => Path.nodeOf(mergeFlags(a, b))),
      )
      const flagSame = Law.same({
        pass: foldMergeFlags,
        cases: flagTerms.map(input => ({ input, envs: [p1] })),
        evaluateInput: evalNodeToAnswer,
        evaluateOutput: evalNodeToAnswer,
      })
      expect(Result.isSuccess(flagSame)).toBe(true)

      // 1c. A broken rewrite (drops the 500_000 cap) MUST fail Law.same
      const brokenFold = Pass.rewrite({
        id: 'shipping.brokenFoldCapRate',
        version: 1,
        rewrite: Kit.Front.bottomUp(node => {
          if (!Node.$is('Call')(node) || node.op !== capRate.descriptor) return node
          const [a, b] = node.args
          return a !== undefined &&
            b !== undefined &&
            Node.$is('Lit')(a) &&
            Node.$is('Lit')(b) &&
            typeof a.value === 'number' &&
            typeof b.value === 'number'
            ? Node.Lit({ value: a.value + b.value })
            : node
        }),
      })
      const brokenSame = Law.same({
        pass: brokenFold,
        cases: capTerms.map(input => ({ input, envs: [p1] })),
        evaluateInput: evalNodeToAnswer,
        evaluateOutput: evalNodeToAnswer,
      })
      expect(Result.isFailure(brokenSame)).toBe(true)

      // 2. Law.sound on annotateNodePass (hasForeignCallFact matches actual AST inspection)
      const soundCases = [
        Path.nodeOf(meetsStandardFloorExpr),
        Result.getOrThrow(foldCapRate.run(Path.nodeOf(meetsStandardFloorExpr))),
        Path.nodeOf(totalRateExpr),
      ]
      const soundRes = Law.sound({
        pass: annotateNodePass,
        cases: soundCases.map(input => ({ input, envs: [p1] })),
        check: (annotated, _env) => {
          const claimed = annotated.fact(hasForeignCallFact)
          const text = Expr.show(Expr.fromNode<Parcel, unknown>(annotated.definition))
          const mentionsShipping = text.includes('shipping.')
          return claimed === mentionsShipping
            ? Option.none()
            : Option.some(`hasForeignCallFact=${String(claimed)} disagrees with ${text}`)
        },
      })
      expect(Result.isSuccess(soundRes)).toBe(true)

      // 3. Law.runs on lowerToRateIrPass (lowered RateIr agrees with Expr.evalResult)
      const lowerableTerms = [
        Result.getOrThrow(annotateNodePass.run(Path.nodeOf(buildRateFloorExpr(5_000)))),
        Result.getOrThrow(annotateNodePass.run(Path.nodeOf(meetsStandardFloorExpr))),
      ]
      const runsRes = Law.runs({
        pass: lowerToRateIrPass,
        cases: lowerableTerms.map(input => ({ input, envs: sampleParcels })),
        reference: (annotated, parcel) => evalNodeToAnswer(annotated.definition, parcel),
        execute: (ir, parcel) =>
          evalRateIr(ir, {
            baseRateCents: parcel.baseRateCents,
            surchargeCents: parcel.surchargeCents,
          }),
      })
      expect(Result.isSuccess(runsRes)).toBe(true)
      if (Result.isSuccess(runsRes)) {
        expect(runsRes.success.checked).toBe(lowerableTerms.length * sampleParcels.length)
      }

      // 4. Law.prints on emitRateJsPass (loaded JS expression agrees with evalRateIr)
      const irTerms = lowerableTerms.map(a => Result.getOrThrow(lowerToRateIrPass.run(a)))
      const printsRes = await Law.prints({
        pass: emitRateJsPass,
        cases: irTerms.map(input => ({ input, envs: sampleParcels })),
        execute: (ir, parcel) =>
          evalRateIr(ir, {
            baseRateCents: parcel.baseRateCents,
            surchargeCents: parcel.surchargeCents,
          }),
        load: async code => {
          const encoded = Buffer.from(`export default (env) => (${code});`).toString('base64')
          const mod = await import(`data:text/javascript;base64,${encoded}`)
          return (parcel: Parcel) =>
            mod.default({
              baseRateCents: parcel.baseRateCents,
              surchargeCents: parcel.surchargeCents,
            })
        },
      })
      expect(Result.isSuccess(printsRes)).toBe(true)

      // 5. Pipeline.runSyncWithTrace + Law.trace + Law.witness
      const traced = Pipeline.runSyncWithTrace(
        shippingEvalPipeline,
        Path.nodeOf(meetsStandardFloorExpr),
      )
      expect(Result.isSuccess(traced.result)).toBe(true)
      expect(traced.stages.length).toBe(4)

      const traceCheck = Law.trace(traced, [
        Law.witness({
          pass: foldCapRate,
          law: 'same',
          check: (input, output) => {
            if (Result.isFailure(output)) return Option.some('rewrite failed')
            for (const p of sampleParcels) {
              if (evalNodeToAnswer(input, p) !== evalNodeToAnswer(output.success, p)) {
                return Option.some(`disagreed on ${p.id}`)
              }
            }
            return Option.none()
          },
        }),
        Law.witness({
          pass: annotateNodePass,
          law: 'sound',
          check: (_input, output) =>
            Result.isSuccess(output) && output.success.fact(hasForeignCallFact) === false
              ? Option.none()
              : Option.some('expected folded term to have no remaining foreign calls'),
        }),
      ])
      expect(Result.isSuccess(traceCheck)).toBe(true)
      if (Result.isSuccess(traceCheck)) {
        expect(Option.isNone(traceCheck.success)).toBe(true)
      }

      // Witness for a pass not in the pipeline fails with UnplacedWitness
      const unplaced = Law.trace(traced, [
        Law.witness({
          pass: foldMergeFlags,
          law: 'same',
          check: () => Option.none(),
        }),
      ])
      expect(Result.isFailure(unplaced)).toBe(true)
      if (Result.isFailure(unplaced)) {
        expect(unplaced.failure._tag).toBe('UnplacedWitness')
      }

      // Pipeline identity includes our custom pass id@version entries
      const frontId = Pipeline.identity(shippingFront)
      expect(frontId).toContain('shipping.foldCapRate@1')
      expect(frontId).toContain('shipping.foldMergeFlags@1')
    })
  })

  describe('4. SQL Lowering Parity on PGlite and node:sqlite (/language/sql, /operation/sql)', () => {
    it('matches Expr.evalResult on both PGlite and node:sqlite and refuses missing lowerings by name', async () => {
      // LanguageSql.sql refuses an incomplete lowering table
      const emptySql = lowerings()
      expect(() => LanguageSql.sql(ShippingLanguage, 'postgres', emptySql)).toThrow(
        /shipping\.capRate@1/,
      )

      // Verified rewrite policy for SQL total claims
      const evidence = [
        ...Conformance.checkOperation(capRate, shippingImpls).evidence,
        ...Conformance.checkOperation(mergeFlags, shippingImpls).evidence,
        ...Conformance.checkOperation(zoneMultiplier, shippingImpls).evidence,
        ...Conformance.checkOperation(higherRate, shippingImpls).evidence,
        ...Conformance.checkOperation(higherScore, shippingImpls).evidence,
      ]
      const verifiedPolicy = Expr.RewritePolicy.verified(evidence)

      // Setup PGlite
      const pgCheck = Result.getOrThrow(
        Sql.toCheck(Parcel, { dialect: 'postgres', column: snakeColumn }),
      )
      const pglite = new PGlite()
      await pglite.exec(`
        CREATE TABLE parcels (
          id TEXT PRIMARY KEY,
          weight_grams INTEGER NOT NULL,
          zone INTEGER NOT NULL,
          base_rate_cents INTEGER NOT NULL,
          surcharge_cents INTEGER NOT NULL,
          risk_score INTEGER NOT NULL,
          handling_flags INTEGER NOT NULL,
          ${pgCheck}
        );
      `)
      for (const p of sampleParcels) {
        await pglite.query(
          `INSERT INTO parcels (id, weight_grams, zone, base_rate_cents, surcharge_cents, risk_score, handling_flags)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            p.id,
            p.weightGrams,
            p.zone,
            p.baseRateCents,
            p.surchargeCents,
            p.riskScore,
            p.handlingFlags,
          ],
        )
      }
      // CHECK rejects surcharge_cents > base_rate_cents
      await expect(
        pglite.query(
          `INSERT INTO parcels (id, weight_grams, zone, base_rate_cents, surcharge_cents, risk_score, handling_flags)
           VALUES ('bad', 100, 1, 500, 900, 10, 0)`,
        ),
      ).rejects.toThrow()

      // Setup node:sqlite
      const sqCheck = Result.getOrThrow(Sql.toCheck(Parcel, { dialect: 'sqlite' }))
      const sqlite = new DatabaseSync(':memory:')
      sqlite.exec(`
        CREATE TABLE parcels (
          id TEXT PRIMARY KEY,
          weightGrams INTEGER NOT NULL,
          zone INTEGER NOT NULL,
          baseRateCents INTEGER NOT NULL,
          surchargeCents INTEGER NOT NULL,
          riskScore INTEGER NOT NULL,
          handlingFlags INTEGER NOT NULL,
          ${sqCheck}
        );
      `)
      const insertParcel = sqlite.prepare(
        `INSERT INTO parcels (id, weightGrams, zone, baseRateCents, surchargeCents, riskScore, handlingFlags)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      for (const p of sampleParcels) {
        insertParcel.run(
          p.id,
          p.weightGrams,
          p.zone,
          p.baseRateCents,
          p.surchargeCents,
          p.riskScore,
          p.handlingFlags,
        )
      }
      expect(() => insertParcel.run('bad', 100, 1, 500, 900, 10, 0)).toThrow()

      const IdRows = Schema.Array(Schema.Struct({ id: Schema.String }))
      const ValRows = Schema.Array(Schema.Struct({ id: Schema.String, val: Schema.Number }))

      // Probe Sql.toValue parity across custom primitive, generic, derived, and expanded expressions
      const valueExprs = [
        { name: 'totalRate', expr: totalRateExpr },
        { name: 'zonedRate', expr: zonedRateExpr },
        { name: 'combinedFlags', expr: combinedFlagsExpr },
        { name: 'expressTotal', expr: expressTotalExpr },
        { name: 'expandedExpressTotal', expr: expandedExpressTotalExpr },
      ] as const

      for (const { expr } of valueExprs) {
        const pgVal = Result.getOrThrow(
          Sql.toValue(expr, {
            dialect: 'postgres',
            rowPrefix: Path.root(),
            column: snakeColumn,
            foreign: shippingPgLowerings,
            rewritePolicy: verifiedPolicy,
            implementations: shippingImpls,
          }),
        )
        const pgRows = await pglite.query<{ id: string; val: number }>(
          `SELECT id, (${pgVal.text}) AS val FROM parcels ORDER BY id`,
          [...pgVal.params],
        )
        for (const row of pgRows.rows) {
          const parcel = sampleParcels.find(p => p.id === row.id)!
          const expected = Result.getOrThrow(
            Expr.evalResult(expr, parcel, { foreign: shippingImpls }),
          )
          expect(Number(row.val)).toBe(expected)
        }

        const sqVal = Result.getOrThrow(
          Sql.toValue(expr, {
            dialect: 'sqlite',
            rowPrefix: Path.root(),
            foreign: shippingSqliteLowerings,
            rewritePolicy: verifiedPolicy,
            implementations: shippingImpls,
          }),
        )
        const sqRows = Schema.decodeUnknownSync(ValRows)(
          sqlite
            .prepare(`SELECT id, (${sqVal.text}) AS val FROM parcels ORDER BY id`)
            .all(...sqVal.params),
        )
        for (const row of sqRows) {
          const parcel = sampleParcels.find(p => p.id === row.id)!
          const expected = Result.getOrThrow(
            Expr.evalResult(expr, parcel, { foreign: shippingImpls }),
          )
          expect(row.val).toBe(expected)
        }
      }

      // Probe Sql.toWhere parity (with and without custom shippingFront)
      const whereExprs = [
        { expr: highPriorityParcelExpr, useFront: false },
        { expr: meetsStandardFloorExpr, useFront: true },
        { expr: hasFragileOrSigExpr, useFront: true },
      ] as const

      for (const { expr, useFront } of whereExprs) {
        const expectedIds = sampleParcels
          .filter(p => {
            const res = Expr.evalResult(expr, p, { foreign: shippingImpls })
            return Result.isSuccess(res) && res.success === true
          })
          .map(p => p.id)
          .sort()

        const pgWhere = Result.getOrThrow(
          Sql.toWhere(expr, {
            dialect: 'postgres',
            rowPrefix: Path.root(),
            column: snakeColumn,
            foreign: shippingPgLowerings,
            rewritePolicy: verifiedPolicy,
            implementations: shippingImpls,
            ...(useFront ? { front: shippingFront } : {}),
          }),
        )
        if (useFront) {
          // Constant-folded front removes LEAST/bitwise ops from the SQL predicate
          expect(pgWhere.text).not.toContain('LEAST')
        }
        const pgMatched = await pglite.query<{ id: string }>(
          `SELECT id FROM parcels WHERE ${pgWhere.text} ORDER BY id`,
          [...pgWhere.params],
        )
        expect(pgMatched.rows.map(r => r.id)).toEqual(expectedIds)

        const sqWhere = Result.getOrThrow(
          Sql.toWhere(expr, {
            dialect: 'sqlite',
            rowPrefix: Path.root(),
            foreign: shippingSqliteLowerings,
            rewritePolicy: verifiedPolicy,
            implementations: shippingImpls,
            ...(useFront ? { front: shippingFront } : {}),
          }),
        )
        const sqMatched = Schema.decodeUnknownSync(IdRows)(
          sqlite
            .prepare(`SELECT id FROM parcels WHERE ${sqWhere.text} ORDER BY id`)
            .all(...sqWhere.params),
        )
        expect(sqMatched.map(r => r.id)).toEqual(expectedIds)
      }

      // Missing SQL lowering refuses with LowerUnsupportedError naming id@version
      const missingRes = Sql.toWhere(highPriorityParcelExpr, {
        dialect: 'postgres',
        rowPrefix: Path.root(),
      })
      expect(Result.isFailure(missingRes)).toBe(true)
      if (Result.isFailure(missingRes)) {
        expect(missingRes.failure).toBeInstanceOf(LowerUnsupportedError)
        expect(missingRes.failure.message).toContain('shipping.capRate@1')
      }

      sqlite.close()
      await pglite.close()
    }, 30_000)
  })

  describe('5. Readers: Compile, Abstract, Prove, Inspect, and Tooling', () => {
    it('probes Compile with and without shippingFront, Abstract, Prove, and Inspect', async () => {
      // Compile.expr refuses custom op without front, succeeds with shippingFront
      expect(() => Compile.expr(meetsStandardFloorExpr)).toThrow(LowerUnsupportedError)
      expect(() => Compile.expr(hasFragileOrSigExpr)).toThrow(LowerUnsupportedError)

      const compiledFloor = Compile.expr(meetsStandardFloorExpr, { front: shippingFront })
      const compiledFlags = Compile.expr(hasFragileOrSigExpr, { front: shippingFront })
      for (const p of sampleParcels) {
        expect(compiledFloor(p)).toEqual({
          ok: true,
          value: Result.getOrThrow(
            Expr.evalResult(meetsStandardFloorExpr, p, { foreign: shippingImpls }),
          ),
        })
        expect(compiledFlags(p)).toEqual({
          ok: true,
          value: Result.getOrThrow(
            Expr.evalResult(hasFragileOrSigExpr, p, { foreign: shippingImpls }),
          ),
        })
      }
      expect(Compile.source(compiledFloor)).toContain('@doeixd/metakit/lowered')

      // Abstract: fieldsOf, facts, checkInvariant
      const fields = Abstract.fieldsOf([[['parcel'], Parcel]])
      expect(fields.size).toBeGreaterThan(0)
      expect([...fields.keys()].some(k => k.includes('baseRateCents'))).toBe(true)
      const facts = Abstract.facts(Parcel)
      const absValid = Abstract.checkInvariant(
        Parcel,
        Ord.lte($parcel.surchargeCents, $parcel.baseRateCents),
      )
      expect(Verdict.isTrue(absValid)).toBe(true)

      const spec = Expr.specialize(Ord.gte($parcel.weightGrams, 1), {}, { facts })
      expect(Verdict.isTrue(Expr.judge(spec.expr, {}))).toBe(true)

      // Prove.invariant: Unknown without front, True with shippingFront
      const withoutFront = await Effect.runPromise(Prove.invariant(Parcel, rateWithinCapInvariant))
      expect(Verdict.isUnknown(withoutFront)).toBe(true)

      const withFront = await Effect.runPromise(
        Prove.invariant(Parcel, rateWithinCapInvariant, { front: shippingFront }),
      )
      expect(Verdict.isTrue(withFront)).toBe(true)

      // Prove.invariant over expanded derived operation (expressFee <= 500_000)
      const expandedBound = await Effect.runPromise(
        Prove.invariant(Parcel, Ord.lte(expandedExpressTotalExpr, 500_000)),
      )
      expect(Verdict.isTrue(expandedBound)).toBe(true)

      // Inspect: fieldSpecs, toJsonSchema, fn
      const specs = Inspect.fieldSpecs(Parcel)
      const baseRateSpec = specs.find(s => s.name === 'baseRateCents')
      expect(Option.getOrUndefined(baseRateSpec!.min)).toBe(0)
      expect(Option.getOrUndefined(baseRateSpec!.max)).toBe(500_000)
      const jsonSchema = Inspect.toJsonSchema(Parcel)
      expect(jsonSchema.title).toBe('Parcel')
      const fnSpec = Inspect.fn(expressFeeFn)
      expect(fnSpec.params.map(p => p.name)).toEqual(['base', 'surcharge'])
    })

    it('indexes operations, language, fn, and expressions in Tooling and runs ToolingVerify', async () => {
      const index = await Effect.runPromise(Tooling.makeIndex(ShippingDefinitions))

      // Tooling.context on language and expression
      const langCtx = await Effect.runPromise(Tooling.context(index, ShippingRefs.language))
      expect(langCtx.kind).toBe('language')

      const exprCtx = await Effect.runPromise(Tooling.context(index, ShippingRefs.highPriority))
      expect(exprCtx.kind).toBe('expr')

      // Tooling.obligations over the index
      const obligations = await Effect.runPromise(Tooling.obligations(index))
      expect(obligations.counts.Refuted).toBe(0)

      // Tooling.manifest & semanticDiff after editing an expression
      const beforeManifest = await Effect.runPromise(Tooling.manifest(ShippingDefinitions))
      const editedFloorRef = Kit.refs('shipping', {
        meetsStandardFloor: Ord.gte($parcel.baseRateCents, Shipping.rate.capRate(2_000, 500)),
      })
      const afterDefs = ShippingDefinitions.map(entry =>
        entry.id === ShippingRefs.meetsStandardFloor.address
          ? Tooling.Definition.expr(editedFloorRef.meetsStandardFloor)
          : entry,
      )
      const afterManifest = await Effect.runPromise(Tooling.manifest(afterDefs))
      const diff = Tooling.semanticDiff(beforeManifest, afterManifest)
      expect(diff.changed.length).toBeGreaterThanOrEqual(1)

      // ToolingVerify.verify
      const verifyReport = await Effect.runPromise(
        ToolingVerify.verify(index, { timeoutMs: 5_000 }),
      )
      expect(verifyReport.ok).toBe(true)
    })
  })
})
