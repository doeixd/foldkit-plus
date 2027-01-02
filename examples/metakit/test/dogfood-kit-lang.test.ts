import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Effect, Option, PrimaryKey, Result, Schema, pipe } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Node, Ord, Path, Verdict } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Compile from '@doeixd/metakit/compile'
import * as Conformance from '@doeixd/metakit/conformance'
import { Id, Money } from '@doeixd/metakit/domain'
import * as Kit from '@doeixd/metakit/kit'
import * as Language from '@doeixd/metakit/language'
import * as Operation from '@doeixd/metakit/operation'
import { LowerUnsupportedError, Pipeline } from '@doeixd/metakit/pass'
import { Law } from '@doeixd/metakit/pass/laws'
import * as Prove from '@doeixd/metakit/prove'
import * as Sql from '@doeixd/metakit/sql'
import * as Syntax from '@doeixd/metakit/syntax'
import * as Tooling from '@doeixd/metakit/tooling'
import * as ToolingVerify from '@doeixd/metakit/tooling/verify'
import {
  EvalSlot,
  Loyalty,
  LoyaltyLanguage,
  Member,
  MemberId,
  PerkLabels,
  Perks,
  Points,
  RewardCredit,
  combinePoints,
  configureThresholds,
  decodeWrapped,
  evaluateReward,
  floorAt,
  foldCombinedPoints,
  formatCredit,
  higherPoints,
  loyaltyFront,
  loyaltyImpls,
  memberRewardsPlan,
  perkAddress,
  perkBonus,
  perkLabel,
  perkPrimaryKey,
  scalePoints,
  scalePointsOf,
} from '../src/dogfood-kit-lang/index.js'
import {
  SqlSlot,
  attachSql,
  loyaltySql,
  pgLowerings,
  sqliteLowerings,
} from '../src/dogfood-kit-lang/sql.js'

const $member = Path.from(Member)

const sampleMembers: ReadonlyArray<Member> = [
  {
    id: Id.value(MemberId, 'mem_starter_0'),
    points: 0,
    tier: 'starter',
    spendCents: 0,
    bonusPct: 100,
    active: true,
  },
  {
    id: Id.value(MemberId, 'mem_silver_1'),
    points: 3_000,
    tier: 'silver',
    spendCents: 45_000,
    bonusPct: 150,
    active: true,
  },
  {
    id: Id.value(MemberId, 'mem_gold_2'),
    points: 4_500,
    tier: 'gold',
    spendCents: 120_000,
    bonusPct: 200,
    active: true,
  },
  {
    id: Id.value(MemberId, 'mem_plat_inactive'),
    points: 8_000,
    tier: 'platinum',
    spendCents: 500_000,
    bonusPct: 250,
    active: false,
  },
  {
    id: Id.value(MemberId, 'mem_cap_3'),
    points: 600_000,
    tier: 'platinum',
    spendCents: 9_000_000,
    bonusPct: 300,
    active: true,
  },
]

const goldMember = sampleMembers[2]!

describe('Build 11 — Typed Loyalty Language on @doeixd/metakit/kit alone', () => {
  it('validates operations, checks laws via Conformance, and reports law obligations', () => {
    expect(Operation.validate(combinePoints)).toBe(combinePoints)
    expect(Operation.validate(scalePoints)).toBe(scalePoints)
    expect(Operation.validate(higherPoints)).toBe(higherPoints)

    const combineReport = Conformance.checkOperation(combinePoints, loyaltyImpls)
    const scaleReport = Conformance.checkOperation(scalePoints, loyaltyImpls)
    const higherReport = Conformance.checkOperation(higherPoints, loyaltyImpls)

    expect(combineReport.ok).toBe(true)
    expect(combineReport.failures).toEqual([])
    expect(combineReport.evidence.length).toBeGreaterThan(0)

    expect(scaleReport.ok).toBe(true)
    expect(scaleReport.failures).toEqual([])
    expect(scaleReport.evidence.length).toBeGreaterThan(0)

    expect(higherReport.ok).toBe(true)
    expect(higherReport.failures).toEqual([])
    expect(higherReport.evidence.length).toBeGreaterThan(0)

    const obligations = Conformance.lawObligations(LoyaltyLanguage, [loyaltyImpls])
    expect(obligations.length).toBeGreaterThan(0)
  })

  it('passes Syntax.testLanguage across artifacts, fingerprints, differential eval, and SQL readiness', async () => {
    const report = await Effect.runPromise(
      Syntax.testLanguage({
        language: LoyaltyLanguage,
        foreign: loyaltyImpls,
        lowerings: loyaltySql,
        dialects: ['sqlite', 'postgres'],
        cases: [
          Syntax.testCase({
            name: 'member-total-points',
            env: { member: Member },
            result: Points,
            expr: Expr.in({ member: Member }, ({ member }) =>
              pipe(
                member.points,
                Loyalty.loyalty.scalePoints(member.bonusPct),
                Loyalty.loyalty.combinePoints(500),
                Loyalty.loyalty.higherPoints(1_000),
                floorAt(100),
              ),
            ),
            samples: sampleMembers.map(member => ({ member })),
          }),
        ],
      }),
    )

    expect(report.passed).toBe(true)
    expect(report.failures).toEqual([])
    expect(report.cases[0]?.jsReady).toBe(true)
    expect(report.cases[0]?.sqlReady).toEqual({ sqlite: true, postgres: true })
  })

  it('evaluates Kit.refs, Kit.table/lookup, Kit.staged carried readers, dual/dualLanguage, and domain helpers', () => {
    expect(perkAddress(Perks.loungePass)).toBe('["loyalty.perk","loungePass"]')
    expect(perkPrimaryKey(Perks.loungePass)).toBe('["loyalty.perk","loungePass"]')
    expect(PrimaryKey.value(Perks.welcome)).toBe('["loyalty.perk","welcome"]')
    expect(perkLabel(Perks.doubleWeekend)).toBe('Double Points Weekend')
    expect(Kit.lookup(PerkLabels, Perks.welcome)).toBe('Welcome Bonus')

    // Identity check: a separate Kit.refs with the same owner string is rejected at runtime.
    const impostorPerks = Kit.refs('loyalty.perk', {
      welcome: { bonus: 999_999, minTier: 'starter' as const },
    })
    expect(() =>
      Reflect.apply(Kit.resolve, undefined, [Perks, impostorPerks.welcome, 'test']),
    ).toThrow()

    // Domain formatting & curated utilities
    expect(formatCredit(2_500)).toBe('25.00 USD')
    expect(Money.minor(RewardCredit, 2_500)).toBe(2_500)
    expect(configureThresholds({ vipPoints: 10_000, floor: 100 })).toEqual({
      vipPoints: 10_000,
      floor: 100,
    })
    expect(decodeWrapped(Points, { payload: 750 })).toEqual({ payload: 750 })

    // Pipeable dualLanguage & dual(self: 1)
    const viaDualLang = pipe($member.points, Loyalty.loyalty.scalePoints($member.bonusPct))
    const viaSelf1 = pipe($member.bonusPct, scalePointsOf($member.points))
    expect(Expr.eval(viaDualLang, goldMember, { foreign: loyaltyImpls })).toBe(9_000)
    expect(Expr.eval(viaSelf1, goldMember, { foreign: loyaltyImpls })).toBe(9_000)

    // perkBonus uses OrderedEnum rank order (gold >= silver, starter < silver)
    expect(Expr.eval(perkBonus($member, Perks.doubleWeekend), goldMember)).toBe(2_000)
    expect(Expr.eval(perkBonus($member, Perks.doubleWeekend), sampleMembers[0]!)).toBe(0)

    // Carried reader inspection & staged plan evaluation
    expect(Kit.hasReader(memberRewardsPlan, EvalSlot)).toBe(true)
    expect(Option.isSome(Kit.findReader(memberRewardsPlan, EvalSlot))).toBe(true)

    // goldMember: scaled = 4500 * 200 / 100 = 9000, tierBonus = 2500, total = 11500 -> VIP = true, voucher = 2500
    expect(evaluateReward(memberRewardsPlan, goldMember, memberRewardsPlan.refs.tierBonus)).toBe(
      2_500,
    )
    expect(evaluateReward(memberRewardsPlan, goldMember, memberRewardsPlan.refs.totalPoints)).toBe(
      11_500,
    )
    expect(
      evaluateReward(memberRewardsPlan, goldMember, memberRewardsPlan.refs.qualifiesForVip),
    ).toBe(true)
    expect(evaluateReward(memberRewardsPlan, goldMember, memberRewardsPlan.refs.voucherCents)).toBe(
      2_500,
    )
    expect(
      evaluateReward(memberRewardsPlan, goldMember, memberRewardsPlan.refs.effectiveBonus),
    ).toBe(5_000)

    // Starter with 0 points hits floorAt(100)
    expect(
      evaluateReward(memberRewardsPlan, sampleMembers[0]!, memberRewardsPlan.refs.totalPoints),
    ).toBe(100)
    // Cap member hits 1_000_000 cap
    expect(
      evaluateReward(memberRewardsPlan, sampleMembers[4]!, memberRewardsPlan.refs.totalPoints),
    ).toBe(1_000_000)
  })

  it('agrees across Expr.evalResult, PGlite (PostgreSQL), and node:sqlite (SQLite)', async () => {
    const combineEvidence = Conformance.checkOperation(combinePoints, loyaltyImpls).evidence
    const scaleEvidence = Conformance.checkOperation(scalePoints, loyaltyImpls).evidence
    const higherEvidence = Conformance.checkOperation(higherPoints, loyaltyImpls).evidence
    const sqlPlan = attachSql(memberRewardsPlan, [
      ...combineEvidence,
      ...scaleEvidence,
      ...higherEvidence,
    ])
    const sqlReader = Kit.readerOf(sqlPlan, SqlSlot)

    const pgWhere = Result.getOrThrow(
      sqlReader.toWhere(sqlPlan.refs.qualifiesForVip.def, 'postgres'),
    )
    const sqliteWhere = Result.getOrThrow(
      sqlReader.toWhere(sqlPlan.refs.qualifiesForVip.def, 'sqlite'),
    )
    const pgTotal = Result.getOrThrow(sqlReader.toValue(sqlPlan.refs.totalPoints.def, 'postgres'))
    const sqliteTotal = Result.getOrThrow(sqlReader.toValue(sqlPlan.refs.totalPoints.def, 'sqlite'))

    // Reference answers from Expr.evalResult
    const refVipIds = sampleMembers
      .filter(m =>
        Result.match(
          Expr.evalResult(sqlPlan.refs.qualifiesForVip.def, m, { foreign: loyaltyImpls }),
          { onSuccess: v => v === true, onFailure: () => false },
        ),
      )
      .map(m => m.id)

    const refTotals = new Map<string, number | null>(
      sampleMembers.map((m): [string, number | null] => [
        m.id,
        Result.getOrThrow(
          Expr.evalResult(sqlPlan.refs.totalPoints.def, m, { foreign: loyaltyImpls }),
        ),
      ]),
    )

    // 1. PGlite (PostgreSQL)
    const pg = new PGlite()
    try {
      await pg.exec(`
        CREATE TABLE members (
          "id" TEXT PRIMARY KEY,
          "points" BIGINT NOT NULL,
          "tier" TEXT NOT NULL,
          "spendCents" BIGINT NOT NULL,
          "bonusPct" BIGINT NOT NULL,
          "active" BOOLEAN NOT NULL
        );
      `)
      for (const m of sampleMembers) {
        await pg.query(
          `INSERT INTO members ("id", "points", "tier", "spendCents", "bonusPct", "active") VALUES ($1, $2, $3, $4, $5, $6)`,
          [m.id, m.points, m.tier, m.spendCents, m.bonusPct, m.active],
        )
      }

      const pgVipRes = await pg.query<{ id: string }>(
        `SELECT "id" FROM members WHERE ${pgWhere.text} ORDER BY "id"`,
        [...pgWhere.params],
      )
      expect(pgVipRes.rows.map(r => r.id)).toEqual([...refVipIds].sort())

      const pgTotalRes = await pg.query<{ id: string; total: string | number }>(
        `SELECT "id", (${pgTotal.text}) AS total FROM members`,
        [...pgTotal.params],
      )
      for (const row of pgTotalRes.rows) {
        expect(Number(row.total)).toBe(refTotals.get(row.id))
      }
    } finally {
      await pg.close()
    }

    // 2. node:sqlite (SQLite)
    const db = new DatabaseSync(':memory:')
    try {
      db.exec(`
        CREATE TABLE members (
          "id" TEXT PRIMARY KEY,
          "points" INTEGER NOT NULL,
          "tier" TEXT NOT NULL,
          "spendCents" INTEGER NOT NULL,
          "bonusPct" INTEGER NOT NULL,
          "active" INTEGER NOT NULL
        );
      `)
      const insert = db.prepare(
        `INSERT INTO members ("id", "points", "tier", "spendCents", "bonusPct", "active") VALUES (?, ?, ?, ?, ?, ?)`,
      )
      for (const m of sampleMembers) {
        insert.run(m.id, m.points, m.tier, m.spendCents, m.bonusPct, m.active ? 1 : 0)
      }

      const IdRow = Schema.Array(Schema.Struct({ id: Schema.String }))
      const TotalRow = Schema.Array(Schema.Struct({ id: Schema.String, total: Schema.Number }))

      const sqliteVipRows = Schema.decodeUnknownSync(IdRow)(
        db
          .prepare(`SELECT "id" FROM members WHERE ${sqliteWhere.text} ORDER BY "id"`)
          .all(...sqliteWhere.params),
      )
      expect(sqliteVipRows.map(r => r.id)).toEqual([...refVipIds].sort())

      const sqliteTotalRows = Schema.decodeUnknownSync(TotalRow)(
        db
          .prepare(`SELECT "id", (${sqliteTotal.text}) AS total FROM members`)
          .all(...sqliteTotal.params),
      )
      for (const row of sqliteTotalRows) {
        expect(row.total).toBe(refTotals.get(row.id))
      }
    } finally {
      db.close()
    }
  }, 60_000)

  it('verifies custom pass laws (Law.same & Law.trace) and probes Compile, Sql, Abstract, and Prove', async () => {
    const evaluate = (node: Node.Node, env: Member) =>
      Result.match(
        Expr.evalResult(Expr.fromNode<Member, unknown>(node), env, { foreign: loyaltyImpls }),
        { onSuccess: value => value, onFailure: refusal => `refused: ${refusal.reason}` },
      )

    const terms = [-1, 0, 500, 500_000, 1_000_000, 1_000_001].flatMap(a =>
      [-1, 0, 2_500, 600_000, 1_000_001].map(b => Path.nodeOf(combinePoints(a, b))),
    )

    const sameResult = Law.same({
      pass: foldCombinedPoints,
      cases: terms.map(input => ({ input, envs: [goldMember] })),
      evaluateInput: evaluate,
      evaluateOutput: evaluate,
    })
    expect(Result.isSuccess(sameResult)).toBe(true)
    if (Result.isSuccess(sameResult)) {
      expect(sameResult.success.checked).toBe(terms.length)
      expect(sameResult.success.declined).toBe(0)
    }

    // Pipeline.runSyncWithTrace + Law.trace + Law.witness
    const constantBonusRule = Ord.gte($member.points, Loyalty.loyalty.combinePoints(2_000, 3_000))
    const traced = Pipeline.runSyncWithTrace(loyaltyFront, Path.nodeOf(constantBonusRule))
    expect(Result.isSuccess(traced.result)).toBe(true)
    const traceResult = Law.trace(traced, [
      Law.witness({
        pass: foldCombinedPoints,
        law: 'same',
        check: (before, after) =>
          Result.match(after, {
            onSuccess: afterNode =>
              evaluate(before, goldMember) === evaluate(afterNode, goldMember)
                ? Option.none()
                : Option.some('foldCombinedPoints changed evaluation result'),
            onFailure: () => Option.some('rewrite pass should not fail'),
          }),
      }),
    ])
    expect(Result.isSuccess(traceResult)).toBe(true)

    // Compile: without front throws LowerUnsupportedError; with front compiles & matches reference
    expect(() => Compile.expr(constantBonusRule)).toThrow(LowerUnsupportedError)
    const compiled = Compile.expr(constantBonusRule, { front: loyaltyFront })
    for (const m of sampleMembers) {
      const refVal = Result.getOrThrow(
        Expr.evalResult(constantBonusRule, m, { foreign: loyaltyImpls }),
      )
      expect(compiled(m)).toEqual({ ok: true, value: refVal })
    }

    // SQL with front folds combinePoints(2000, 3000) into literal 5000 (no LEAST/MIN)
    const pgFolded = Result.getOrThrow(
      Sql.toWhere(constantBonusRule, {
        dialect: 'postgres',
        rowPrefix: Path.root(),
        foreign: pgLowerings,
        front: loyaltyFront,
      }),
    )
    expect(pgFolded.text).not.toContain('LEAST')
    expect(pgFolded.params).toContain(5_000)

    const sqliteFolded = Result.getOrThrow(
      Sql.toWhere(constantBonusRule, {
        dialect: 'sqlite',
        rowPrefix: Path.root(),
        foreign: sqliteLowerings,
        front: loyaltyFront,
      }),
    )
    expect(sqliteFolded.text).not.toContain('MIN')
    expect(sqliteFolded.params).toContain(5_000)

    // Abstract: bounds checking & specialization over Member
    const facts = Abstract.facts(Member)
    const nonNegativePoints = Ord.gte($member.points, 0)
    expect(Verdict.isTrue(Abstract.checkInvariant(Member, nonNegativePoints))).toBe(true)
    expect(Verdict.isTrue(Expr.judge(nonNegativePoints, {}, { facts }))).toBe(true)
    const specialized = Expr.specialize(
      Expr.when(nonNegativePoints, { then: 'valid', else: 'impossible' }),
      {},
      { facts },
    )
    expect(Expr.eval(specialized.expr, goldMember)).toBe('valid')

    // Prove: without front, combinePoints(500_000, 500_000) is undecided; with front, it is proved!
    const boundedGoal = Ord.lte($member.points, Loyalty.loyalty.combinePoints(500_000, 500_000))
    const withoutFrontProof = await Effect.runPromise(Prove.invariant(Member, boundedGoal))
    expect(Verdict.isUnknown(withoutFrontProof)).toBe(true)

    const withFrontProof = await Effect.runPromise(
      Prove.invariant(Member, boundedGoal, { front: loyaltyFront }),
    )
    expect(Verdict.isTrue(withFrontProof)).toBe(true)

    // Language readiness check
    const portableReadiness = Language.readiness(constantBonusRule, { _tag: 'portable' })
    expect(portableReadiness.portable).toBe(true)
    expect(portableReadiness.requiredForeignOps).toContain('loyalty.combinePoints@1')
  })

  it('indexes definitions with @doeixd/metakit/tooling and runs context, obligations, and verify', async () => {
    const defs = Kit.refs('loyalty.defs', {
      language: LoyaltyLanguage,
      combinePoints,
      scalePoints,
      higherPoints,
      qualifiesForVip: memberRewardsPlan.refs.qualifiesForVip.def,
      totalPoints: memberRewardsPlan.refs.totalPoints.def,
    })

    const entries = [
      Tooling.Definition.language(defs.language),
      Tooling.Definition.operation(defs.combinePoints),
      Tooling.Definition.operation(defs.scalePoints),
      Tooling.Definition.operation(defs.higherPoints),
      Tooling.Definition.expr(defs.qualifiesForVip),
      Tooling.Definition.expr(defs.totalPoints),
    ]

    const index = Effect.runSync(Tooling.makeIndex(entries))

    const ctx = Effect.runSync(Tooling.context(index, defs.qualifiesForVip))
    expect(ctx.kind).toBe('expr')
    expect(ctx.id).toBe(defs.qualifiesForVip.address)

    const obligations = Effect.runSync(Tooling.obligations(index))
    expect(obligations.claims.length).toBeGreaterThan(0)
    const countSum = Object.values(obligations.counts).reduce((sum, n) => sum + n, 0)
    expect(countSum).toBe(obligations.claims.length)

    const manifest = Effect.runSync(Tooling.manifest(entries))
    expect(manifest.definitions.length).toBe(entries.length)

    const verified = await Effect.runPromise(ToolingVerify.verify(index))
    expect(verified.ok).toBe(true)
    expect(verified.exitCode).toBe(0)
  })
})
