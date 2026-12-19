import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Cause, Effect, Exit, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Ord, Path, Transition } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Compile from '@doeixd/metakit/compile'
import * as CompileStored from '@doeixd/metakit/compile/stored'
import * as Conformance from '@doeixd/metakit/conformance'
import { Decimal, Id, Money } from '@doeixd/metakit/domain'
import * as History from '@doeixd/metakit/history'
import * as Inspect from '@doeixd/metakit/inspect'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Language from '@doeixd/metakit/language'
import * as Prove from '@doeixd/metakit/prove'
import * as Sql from '@doeixd/metakit/sql'
import * as SqlStored from '@doeixd/metakit/sql/stored'
import * as Tooling from '@doeixd/metakit/tooling'
import * as ToolingVerify from '@doeixd/metakit/tooling/verify'
import * as Verdict from '@doeixd/metakit/verdict'
import {
  ClientPublishPricingRule,
  FlagId,
  FlagRefs,
  MismatchedEvalContext,
  PortableEvalContext,
  PostImplementationDefinitions,
  PreImplementationDefinitions,
  PricingConfig,
  PricingMachine,
  PublishPricingRule,
  PublishPricingRuleContract,
  RevisedDefinitions,
  Usd,
  betaFlagBundleRule,
  betaFlagRuleV1,
  betaFlagRuleV2,
  domainDiscountCents,
  effectivePriceBundleRule,
  effectivePriceRule,
  initialPricingConfig,
  pricingHappyHistory,
  publishRuleHistory,
  segmentAccessRule,
  segmentCombinedRoleCount,
} from '../src/dogfood-flags/index.js'

const sampleContexts: ReadonlyArray<PortableEvalContext> = [
  {
    userId: 'u-1',
    email: '  Alice@ACME.IO ',
    country: 'US',
    plan: 'starter',
    seatCount: 6,
    basePriceCents: Money.minor(Usd, 4_000),
    accountAgeDays: 45,
    isBetaOptIn: true,
  },
  {
    userId: 'u-2',
    email: 'bob@example.com',
    country: 'GB',
    plan: 'pro',
    seatCount: 2,
    basePriceCents: Money.minor(Usd, 2_500),
    accountAgeDays: 60,
    isBetaOptIn: true,
  },
  {
    userId: 'u-3',
    email: 'carol@corp.io',
    country: 'DE',
    plan: 'enterprise',
    seatCount: 12,
    basePriceCents: Money.minor(Usd, 5_000),
    accountAgeDays: 120,
    isBetaOptIn: true,
  },
  {
    userId: 'u-4',
    email: 'dave@acme.io',
    country: 'JP',
    plan: 'enterprise',
    seatCount: 20,
    basePriceCents: Money.minor(Usd, 3_000),
    accountAgeDays: 90,
    isBetaOptIn: true,
  },
  {
    userId: 'u-5',
    email: 'erin@acme.io',
    country: 'CA',
    plan: 'free',
    seatCount: 4,
    basePriceCents: Money.minor(Usd, 400),
    accountAgeDays: 20,
    isBetaOptIn: true,
  },
  {
    userId: 'u-6',
    email: 'frank@example.com',
    country: 'US',
    plan: 'pro',
    seatCount: 1,
    basePriceCents: Money.minor(Usd, 300),
    accountAgeDays: 100,
    isBetaOptIn: false,
  },
]

const snakeColumn = (segments: ReadonlyArray<string>) =>
  segments
    .join('_')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()

const cloneJson = (value: unknown): unknown => JSON.parse(JSON.stringify(value))

const decodeFlagOpts = {
  schema: PortableEvalContext,
  result: Schema.Boolean,
} as const

const decodePriceOpts = {
  schema: PortableEvalContext,
  result: Schema.Int,
} as const

describe('W11 Cold Build 5 — Feature-Flag & Pricing Rules Engine', () => {
  describe('1. Runtime-authored portable rules, Interpreter, Domain, Sets, and Inspect', () => {
    it('round-trips operator rules via Artifact encode/decode & bundles and matches Interpreter vs Expr.evalResult', async () => {
      // Encode expression artifact -> JSON -> decodeForSchema
      const flagArtifact = await Effect.runPromise(Artifact.encodeExpr(betaFlagRuleV1))
      const flagJson = cloneJson(flagArtifact)
      const decodedFlag = await Effect.runPromise(
        Artifact.decodeForSchema(flagJson, decodeFlagOpts),
      )

      // Encode sliced-env expression artifact -> JSON -> decodeExpr
      const slicedArtifact = await Effect.runPromise(Artifact.encodeExpr(betaFlagBundleRule))
      const decodedSliced = await Effect.runPromise(
        Artifact.decodeExpr(cloneJson(slicedArtifact), {
          env: { ctx: PortableEvalContext },
          result: Schema.Boolean,
        }),
      )

      const priceArtifact = await Effect.runPromise(Artifact.encodeExpr(effectivePriceRule))
      const decodedPrice = await Effect.runPromise(
        Artifact.decodeForSchema(cloneJson(priceArtifact), decodePriceOpts),
      )

      // Fingerprints match across encode/decode
      const fpOriginal = await Effect.runPromise(Artifact.fingerprint(betaFlagRuleV1))
      const fpDecoded = await Effect.runPromise(Artifact.fingerprint(decodedFlag))
      expect(fpDecoded).toBe(fpOriginal)

      // Portable bundle round-trip (Language.safeIntK3)
      const bundleOpts = {
        env: { ctx: PortableEvalContext },
        profile: Language.safeIntK3,
      } as const

      const flagBundle = await Effect.runPromise(
        Artifact.encodeExprBundle(betaFlagBundleRule, bundleOpts),
      )
      const decodedFlagBundle = await Effect.runPromise(
        Artifact.decodeBundle(cloneJson(flagBundle), bundleOpts),
      )
      expect(decodedFlagBundle.fingerprint).toBe(flagBundle.fingerprint)
      expect(decodedFlagBundle.profile).toBe(Language.safeIntK3.id)

      const priceBundle = await Effect.runPromise(
        Artifact.encodeExprBundle(effectivePriceBundleRule, bundleOpts),
      )
      const decodedPriceBundle = await Effect.runPromise(
        Artifact.decodeBundle(cloneJson(priceBundle), bundleOpts),
      )
      expect(decodedPriceBundle.fingerprint).toBe(priceBundle.fingerprint)

      // Interpreter.prepare + evaluateSync vs Expr.evalResult parity
      const preparedFlag = await Effect.runPromise(Interpreter.prepare(decodedFlag))
      const preparedPrice = await Effect.runPromise(Interpreter.prepare(decodedPrice))
      expect(Option.getOrNull(preparedFlag.fingerprint)).toBe(fpOriginal)

      for (const ctx of sampleContexts) {
        const refFlag = Result.getOrThrow(Expr.evalResult(betaFlagRuleV1, ctx))
        const decFlag = Result.getOrThrow(Expr.evalResult(decodedFlag, ctx))
        const decSlicedFlag = Result.getOrThrow(Expr.evalResult(decodedSliced, { ctx }))
        const interpSyncFlag = preparedFlag.evaluateSync(ctx)
        const interpEffectFlag = await Effect.runPromise(Interpreter.evalExpr(decodedFlag, ctx))
        expect(decFlag).toBe(refFlag)
        expect(decSlicedFlag).toBe(refFlag)
        expect(interpSyncFlag).toBe(refFlag)
        expect(interpEffectFlag).toBe(refFlag)

        const refPrice = Result.getOrThrow(Expr.evalResult(effectivePriceRule, ctx))
        const decPrice = Result.getOrThrow(Expr.evalResult(decodedPrice, ctx))
        const interpSyncPrice = preparedPrice.evaluateSync(ctx)
        expect(decPrice).toBe(refPrice)
        expect(interpSyncPrice).toBe(refPrice)
      }

      // Specific expected business outcomes
      expect(preparedFlag.evaluateSync(sampleContexts[0]!)).toBe(true)
      expect(preparedFlag.evaluateSync(sampleContexts[3]!)).toBe(false)
      expect(preparedFlag.evaluateSync(sampleContexts[4]!)).toBe(false)
      expect(Expr.eval(betaFlagRuleV2, sampleContexts[4]!)).toBe(true)
      expect(preparedPrice.evaluateSync(sampleContexts[2]!)).toBe(2_600)
      expect(preparedPrice.evaluateSync(sampleContexts[3]!)).toBe(0)
      expect(preparedPrice.evaluateSync(sampleContexts[1]!)).toBe(2_000)
      expect(preparedPrice.evaluateSync(sampleContexts[5]!)).toBe(300)
    })

    it('evaluates Domain types (Id, Money, Decimal, OrderedEnum), Sets, and Inspect explanations', () => {
      // Id validation
      const id = Id.value(FlagId, 'flg_beta_checkout')
      expect(id).toBe('flg_beta_checkout')
      expect(() => Id.value(FlagId, 'bad_prefix')).toThrow()

      // Domain pricing with Money.mul + Decimal + OrderedEnum
      const proDiscount = Expr.eval(domainDiscountCents, {
        plan: 'pro',
        listPrice: Money.minor(Usd, 1_235),
        rate: Decimal.units(15, 2),
      })
      expect(proDiscount).toBe(185)
      expect(Money.format(Usd, proDiscount)).toBe('1.85 USD')

      const starterDiscount = Expr.eval(domainDiscountCents, {
        plan: 'starter',
        listPrice: Money.minor(Usd, 1_235),
        rate: Decimal.units(15, 2),
      })
      expect(starterDiscount).toBe(0)

      // Sets rules
      const allowedSeg = {
        userRoles: ['beta', 'billing', 'admin'],
        requiredRoles: ['beta', 'billing'],
        blockedRoles: ['suspended'],
      }
      const blockedSeg = {
        userRoles: ['beta', 'billing', 'suspended'],
        requiredRoles: ['beta'],
        blockedRoles: ['suspended'],
      }
      expect(Expr.eval(segmentAccessRule, allowedSeg)).toBe(true)
      expect(Expr.eval(segmentAccessRule, blockedSeg)).toBe(false)
      expect(Expr.eval(segmentCombinedRoleCount, allowedSeg)).toBe(3)

      // Inspect: fieldSpecs, toJsonSchema, Expr.show, Expr.explain
      const specs = Inspect.fieldSpecs(PricingConfig)
      const rolloutSpec = specs.find(s => s.name === 'rolloutPct')
      expect(rolloutSpec).toBeDefined()
      expect(Option.getOrNull(rolloutSpec!.min)).toBe(0)
      expect(Option.getOrNull(rolloutSpec!.max)).toBe(100)

      const jsonSchema = Inspect.toJsonSchema(PricingConfig)
      expect(jsonSchema.title).toBe('PricingConfig')
      expect(jsonSchema.description).toContain('feature flag')
      const RolloutJsonProps = Schema.Struct({
        rolloutPct: Schema.Struct({
          minimum: Schema.Number,
          maximum: Schema.Number,
        }),
      })
      const decodedProps = Schema.decodeUnknownSync(RolloutJsonProps)(jsonSchema.properties)
      expect(decodedProps.rolloutPct.minimum).toBe(0)
      expect(decodedProps.rolloutPct.maximum).toBe(100)

      // Operator-facing rule display & explanation
      const shown = Expr.show(betaFlagRuleV1)
      expect(shown).toContain('isBetaOptIn')
      expect(shown).toContain('@acme.io')

      const explained = Expr.explain(betaFlagRuleV1, sampleContexts[3]!)
      expect(Verdict.isFalse(explained.verdict)).toBe(true)
      expect(explained.parts.length).toBeGreaterThan(0)
    })

    it('enforces contract-first type safety and verifies authored histories', async () => {
      const _rejectUnimplemented = () => {
        // @ts-expect-error — unimplemented TransitionContract cannot be stepped
        return Transition.step(PublishPricingRuleContract, initialPricingConfig, {
          rolloutPct: 50,
          activeDiscountCents: 2_000,
        })
      }
      void _rejectUnimplemented

      const budget = { steps: 50, evaluations: 5_000 } as const
      const contractRun = await Effect.runPromise(
        History.verifyContract(PublishPricingRuleContract, PublishPricingRule, publishRuleHistory, {
          budget,
        }),
      )
      expect(History.passed(contractRun)).toBe(true)

      const machineRun = await Effect.runPromise(
        History.verify(PricingMachine, pricingHappyHistory, History.runner, { budget }),
      )
      expect(History.passed(machineRun)).toBe(true)
    })
  })

  describe('2. Untrusted payload security (typed rejections, zero crashes)', () => {
    const runFailure = async <A, E>(eff: Effect.Effect<A, E>): Promise<E> => {
      const exit = await Effect.runPromiseExit(eff)
      expect(Exit.isFailure(exit)).toBe(true)
      if (Exit.isSuccess(exit)) {
        throw new Error('Expected Effect failure')
      }
      const failOpt = Cause.findErrorOption(exit.cause)
      expect(Option.isSome(failOpt)).toBe(true)
      return Option.getOrThrow(failOpt)
    }

    it('rejects malformed, tampered, unknown-op, and bad-arity JSON artifacts cleanly', async () => {
      const validArtifact = await Effect.runPromise(Artifact.encodeExpr(betaFlagRuleV1))

      // 1. Bad codecVersion
      const badVersion = { ...validArtifact, codecVersion: 99 }
      const errVersion = await runFailure(Artifact.decodeForSchema(badVersion, decodeFlagOpts))
      expect(errVersion._tag).toBe('ArtifactDecodeError')

      // 2. Non-object / malformed payload
      const errMalformed = await runFailure(
        Artifact.decodeForSchema('not-an-artifact', decodeFlagOpts),
      )
      expect(errMalformed._tag).toBe('ArtifactDecodeError')

      // 3. Out-of-range node index
      const badIndex = {
        codecVersion: 2,
        nodes: [{ _tag: 'Call', op: { _tag: 'Core', id: 'bool.not' }, args: [999] }],
      }
      const errIndex = await runFailure(Artifact.decodeForSchema(badIndex, decodeFlagOpts))
      expect(errIndex._tag).toBe('ArtifactDecodeError')

      // 4. Unknown operator id
      const unknownOp = {
        codecVersion: 2,
        nodes: [
          { _tag: 'Lit', value: 1 },
          { _tag: 'Call', op: { _tag: 'Core', id: 'evil.evalJs' }, args: [0] },
        ],
      }
      const errOp = await runFailure(Artifact.decodeForSchema(unknownOp, decodeFlagOpts))
      expect(errOp._tag).toBe('UnknownOperationError')

      // 5. Wrong operator arity (bool.not expects 1 arg, given 2)
      const badArity = {
        codecVersion: 2,
        nodes: [
          { _tag: 'Lit', value: true },
          { _tag: 'Call', op: { _tag: 'Core', id: 'bool.not' }, args: [0, 0] },
        ],
      }
      const errArity = await runFailure(Artifact.decodeForSchema(badArity, decodeFlagOpts))
      expect(errArity._tag).toBe('ArtifactDecodeError')

      // 6. Tampered bundle fingerprint
      const bundle = await Effect.runPromise(
        Artifact.encodeExprBundle(betaFlagBundleRule, {
          env: { ctx: PortableEvalContext },
          profile: Language.safeIntK3,
        }),
      )
      const tamperedBundle = {
        ...bundle,
        fingerprint: 'sha256:' + '0'.repeat(64),
      }
      const errTampered = await runFailure(
        Artifact.decodeBundle(tamperedBundle, {
          env: { ctx: PortableEvalContext },
          profile: Language.safeIntK3,
        }),
      )
      expect(errTampered._tag).toBe('BundleRefusedError')
    })

    it('rejects mismatched schema interfaces with ArtifactClaimError', async () => {
      const flagArtifact = await Effect.runPromise(Artifact.encodeExpr(betaFlagRuleV1))
      const errExpr = await runFailure(
        Artifact.decodeForSchema(cloneJson(flagArtifact), {
          schema: MismatchedEvalContext,
          result: Schema.Boolean,
        }),
      )
      expect(errExpr._tag).toBe('ArtifactClaimError')

      const flagBundle = await Effect.runPromise(
        Artifact.encodeExprBundle(betaFlagBundleRule, {
          env: { ctx: PortableEvalContext },
          profile: Language.safeIntK3,
        }),
      )
      const errBundle = await runFailure(
        Artifact.decodeBundle(cloneJson(flagBundle), {
          env: { ctx: MismatchedEvalContext },
          profile: Language.safeIntK3,
        }),
      )
      expect(errBundle._tag).toBe('ArtifactClaimError')
    })

    it('refuses Path.read: null by default on untrusted artifacts', async () => {
      const validArtifact = await Effect.runPromise(Artifact.encodeExpr(betaFlagRuleV1))
      const strippedNodes = validArtifact.nodes.map(node =>
        node._tag === 'Path' ? { ...node, read: null } : node,
      )
      const nullReadArtifact = { ...validArtifact, nodes: strippedNodes }

      const errNullRead = await runFailure(
        Artifact.decodeForSchema(nullReadArtifact, decodeFlagOpts),
      )
      expect(errNullRead._tag).toBe('ArtifactClaimError')
    })

    it('rejects oversized payloads with ArtifactLimitError', async () => {
      // Oversized string literal (> 65,536 chars)
      const hugeStringArtifact = {
        codecVersion: 2,
        nodes: [{ _tag: 'Lit', value: 'x'.repeat(70_000) }],
      }
      const errStr = await runFailure(Artifact.decodeForSchema(hugeStringArtifact, decodeFlagOpts))
      expect(errStr._tag).toBe('ArtifactLimitError')

      // Exceeding maxNodes limit via options
      const validArtifact = await Effect.runPromise(Artifact.encodeExpr(betaFlagRuleV1))
      const errNodes = await runFailure(
        Artifact.decodeForSchema(cloneJson(validArtifact), {
          ...decodeFlagOpts,
          limits: { maxNodes: 3 },
        }),
      )
      expect(errNodes._tag).toBe('ArtifactLimitError')
    })
  })

  describe('3. Evidence caching & Cross-reader parity (SQL PGlite + node:sqlite, Compile, Abstract, Prove, Conformance, Tooling)', () => {
    it('maintains parity across PGlite, node:sqlite, Compile, Interpreter, and Expr.evalResult', async () => {
      const decodedFlag = await Effect.runPromise(
        Artifact.decodeForSchema(
          cloneJson(await Effect.runPromise(Artifact.encodeExpr(betaFlagRuleV1))),
          decodeFlagOpts,
        ),
      )
      const decodedPrice = await Effect.runPromise(
        Artifact.decodeForSchema(
          cloneJson(await Effect.runPromise(Artifact.encodeExpr(effectivePriceRule))),
          decodePriceOpts,
        ),
      )

      const pgCheck = Result.getOrThrow(
        Sql.toCheck(PricingConfig, { dialect: 'postgres', column: snakeColumn }),
      )
      const sqCheck = Result.getOrThrow(Sql.toCheck(PricingConfig, { dialect: 'sqlite' }))

      // Setup PGlite
      const pglite = new PGlite()
      await pglite.exec(`
        CREATE TABLE eval_contexts (
          user_id TEXT PRIMARY KEY,
          email TEXT NOT NULL,
          country TEXT NOT NULL,
          plan TEXT NOT NULL,
          seat_count INTEGER NOT NULL,
          base_price_cents INTEGER NOT NULL,
          account_age_days INTEGER NOT NULL,
          is_beta_opt_in BOOLEAN NOT NULL
        );
        CREATE TABLE pricing_configs (
          flag_key TEXT PRIMARY KEY,
          enabled BOOLEAN NOT NULL,
          rollout_pct INTEGER NOT NULL,
          base_price_cents INTEGER NOT NULL,
          max_discount_cents INTEGER NOT NULL,
          active_discount_cents INTEGER NOT NULL,
          revision INTEGER NOT NULL,
          ${pgCheck}
        );
      `)

      for (const c of sampleContexts) {
        await pglite.query(
          `INSERT INTO eval_contexts
            (user_id, email, country, plan, seat_count, base_price_cents, account_age_days, is_beta_opt_in)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            c.userId,
            c.email,
            c.country,
            c.plan,
            c.seatCount,
            c.basePriceCents,
            c.accountAgeDays,
            c.isBetaOptIn,
          ],
        )
      }

      // Valid PricingConfig passes Postgres CHECK; invalid one fails
      await pglite.query(
        `INSERT INTO pricing_configs
          (flag_key, enabled, rollout_pct, base_price_cents, max_discount_cents, active_discount_cents, revision)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          initialPricingConfig.flagKey,
          initialPricingConfig.enabled,
          initialPricingConfig.rolloutPct,
          initialPricingConfig.basePriceCents,
          initialPricingConfig.maxDiscountCents,
          initialPricingConfig.activeDiscountCents,
          initialPricingConfig.revision,
        ],
      )
      await expect(
        pglite.query(
          `INSERT INTO pricing_configs
            (flag_key, enabled, rollout_pct, base_price_cents, max_discount_cents, active_discount_cents, revision)
           VALUES ('flg_bad', TRUE, 50, 10000, 3000, 4000, 1)`,
        ),
      ).rejects.toThrow()

      // Setup node:sqlite
      const sqlite = new DatabaseSync(':memory:')
      sqlite.exec(`
        CREATE TABLE eval_contexts (
          userId TEXT PRIMARY KEY,
          email TEXT NOT NULL,
          country TEXT NOT NULL,
          plan TEXT NOT NULL,
          seatCount INTEGER NOT NULL,
          basePriceCents INTEGER NOT NULL,
          accountAgeDays INTEGER NOT NULL,
          isBetaOptIn INTEGER NOT NULL
        );
        CREATE TABLE pricing_configs (
          flagKey TEXT PRIMARY KEY,
          enabled INTEGER NOT NULL,
          rolloutPct INTEGER NOT NULL,
          basePriceCents INTEGER NOT NULL,
          maxDiscountCents INTEGER NOT NULL,
          activeDiscountCents INTEGER NOT NULL,
          revision INTEGER NOT NULL,
          ${sqCheck}
        );
      `)

      const insertCtx = sqlite.prepare(
        `INSERT INTO eval_contexts
          (userId, email, country, plan, seatCount, basePriceCents, accountAgeDays, isBetaOptIn)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      for (const c of sampleContexts) {
        insertCtx.run(
          c.userId,
          c.email,
          c.country,
          c.plan,
          c.seatCount,
          c.basePriceCents,
          c.accountAgeDays,
          c.isBetaOptIn ? 1 : 0,
        )
      }

      const insertCfg = sqlite.prepare(
        `INSERT INTO pricing_configs
          (flagKey, enabled, rolloutPct, basePriceCents, maxDiscountCents, activeDiscountCents, revision)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      insertCfg.run(
        initialPricingConfig.flagKey,
        initialPricingConfig.enabled ? 1 : 0,
        initialPricingConfig.rolloutPct,
        initialPricingConfig.basePriceCents,
        initialPricingConfig.maxDiscountCents,
        initialPricingConfig.activeDiscountCents,
        initialPricingConfig.revision,
      )
      expect(() => insertCfg.run('flg_bad', 1, 50, 10_000, 3_000, 4_000, 1)).toThrow()

      // 1. Sql.toWhere parity (decoded runtime rule!) on PGlite & node:sqlite vs Expr.evalResult
      const expectedFlagIds = sampleContexts
        .filter(c => Result.getOrThrow(Expr.evalResult(betaFlagRuleV1, c)) === true)
        .map(c => c.userId)
        .sort()

      const pgWhere = Result.getOrThrow(
        Sql.toWhere(decodedFlag, {
          dialect: 'postgres',
          rowPrefix: Path.root(),
          column: snakeColumn,
        }),
      )
      const pgFlagged = await pglite.query<{ user_id: string }>(
        `SELECT user_id FROM eval_contexts WHERE ${pgWhere.text} ORDER BY user_id`,
        [...pgWhere.params],
      )
      expect(pgFlagged.rows.map(r => r.user_id)).toEqual(expectedFlagIds)

      const sqWhere = Result.getOrThrow(
        Sql.toWhere(decodedFlag, {
          dialect: 'sqlite',
          rowPrefix: Path.root(),
        }),
      )
      const UserIdRows = Schema.Array(Schema.Struct({ userId: Schema.String }))
      const sqFlagged = Schema.decodeUnknownSync(UserIdRows)(
        sqlite
          .prepare(`SELECT userId FROM eval_contexts WHERE ${sqWhere.text} ORDER BY userId`)
          .all(...sqWhere.params),
      )
      expect(sqFlagged.map(r => r.userId)).toEqual(expectedFlagIds)

      // 2. Sql.toValue parity (decoded runtime pricing rule!) on PGlite & node:sqlite vs Expr.evalResult
      const pgVal = Result.getOrThrow(
        Sql.toValue(decodedPrice, {
          dialect: 'postgres',
          rowPrefix: Path.root(),
          column: snakeColumn,
        }),
      )
      const pgPrices = await pglite.query<{ user_id: string; price: number }>(
        `SELECT user_id, (${pgVal.text}) AS price FROM eval_contexts ORDER BY user_id`,
        [...pgVal.params],
      )
      for (const row of pgPrices.rows) {
        const ctx = sampleContexts.find(c => c.userId === row.user_id)!
        expect(Number(row.price)).toBe(Result.getOrThrow(Expr.evalResult(effectivePriceRule, ctx)))
      }

      const sqVal = Result.getOrThrow(
        Sql.toValue(decodedPrice, {
          dialect: 'sqlite',
          rowPrefix: Path.root(),
        }),
      )
      const PriceRows = Schema.Array(Schema.Struct({ userId: Schema.String, price: Schema.Number }))
      const sqPrices = Schema.decodeUnknownSync(PriceRows)(
        sqlite
          .prepare(`SELECT userId, (${sqVal.text}) AS price FROM eval_contexts ORDER BY userId`)
          .all(...sqVal.params),
      )
      for (const row of sqPrices) {
        const ctx = sampleContexts.find(c => c.userId === row.userId)!
        expect(row.price).toBe(Result.getOrThrow(Expr.evalResult(effectivePriceRule, ctx)))
      }

      // 3. Compile.expr & Compile.transition parity
      const compiledFlag = Compile.expr(decodedFlag)
      const compiledPrice = Compile.expr(decodedPrice)
      for (const ctx of sampleContexts) {
        expect(compiledFlag(ctx)).toEqual({
          ok: true,
          value: Result.getOrThrow(Expr.evalResult(betaFlagRuleV1, ctx)),
        })
        expect(compiledPrice(ctx)).toEqual({
          ok: true,
          value: Result.getOrThrow(Expr.evalResult(effectivePriceRule, ctx)),
        })
      }

      const compiledPublish = Compile.transition(ClientPublishPricingRule)
      const pubInput = { rolloutPct: 80, activeDiscountCents: 2_500 }
      const refStep = Result.getOrThrow(
        Transition.step(ClientPublishPricingRule, initialPricingConfig, pubInput),
      )
      const compStep = compiledPublish(initialPricingConfig, pubInput)
      expect(compStep.ok).toBe(true)
      if (compStep.ok) {
        expect(compStep.state).toEqual(refStep.state)
      }

      sqlite.close()
      await pglite.close()
    })

    it('caches SQL and compiled JS in EvidenceStore and invalidates on rule edit', async () => {
      const storeLayer = Artifact.EvidenceStore.layerMemory

      const program = Effect.gen(function* () {
        // SqlStored: miss -> hit -> edit invalidation (v1 -> v2)
        const s1 = yield* SqlStored.toWhere(betaFlagRuleV1, {
          dialect: 'postgres',
          rowPrefix: Path.root(),
        })
        const s2 = yield* SqlStored.toWhere(betaFlagRuleV1, {
          dialect: 'postgres',
          rowPrefix: Path.root(),
        })
        const s3 = yield* SqlStored.toWhere(betaFlagRuleV2, {
          dialect: 'postgres',
          rowPrefix: Path.root(),
        })

        const v1 = yield* SqlStored.toValue(effectivePriceRule, {
          dialect: 'sqlite',
          rowPrefix: Path.root(),
        })
        const v2 = yield* SqlStored.toValue(effectivePriceRule, {
          dialect: 'sqlite',
          rowPrefix: Path.root(),
        })

        const chk1 = yield* SqlStored.toCheck(PricingConfig, { dialect: 'postgres' })
        const chk2 = yield* SqlStored.toCheck(PricingConfig, { dialect: 'postgres' })

        // CompileStored: miss -> hit -> edit invalidation (v1 -> v2)
        const c1 = yield* CompileStored.expr(betaFlagRuleV1)
        const c2 = yield* CompileStored.expr(betaFlagRuleV1)
        const c3 = yield* CompileStored.expr(betaFlagRuleV2)

        const t1 = yield* CompileStored.transition(ClientPublishPricingRule)
        const t2 = yield* CompileStored.transition(ClientPublishPricingRule)

        return { s1, s2, s3, v1, v2, chk1, chk2, c1, c2, c3, t1, t2 }
      }).pipe(Effect.provide(storeLayer))

      const res = await Effect.runPromise(program)
      expect(res.s1.reused).toBe(false)
      expect(res.s2.reused).toBe(true)
      expect(res.s2.sql).toEqual(res.s1.sql)
      expect(res.s3.reused).toBe(false)
      expect(res.s3.sql.params).not.toEqual(res.s1.sql.params)

      expect(res.v1.reused).toBe(false)
      expect(res.v2.reused).toBe(true)

      expect(res.chk1.reused).toBe(false)
      expect(res.chk2.reused).toBe(true)

      expect(res.c1.reused).toBe(false)
      expect(res.c2.reused).toBe(true)
      expect(res.c3.reused).toBe(false)

      expect(res.t1.reused).toBe(false)
      expect(res.t2.reused).toBe(true)
    })

    it('probes Abstract, Prove, Conformance, and Tooling (+ semanticDiff & ToolingVerify.verify)', async () => {
      // Abstract: synchronous interval/zone checks (invariant, transition, facts)
      const $cfg = Path.from(PricingConfig)
      const absInvariant = Abstract.checkInvariant(
        PricingConfig,
        Ord.lte($cfg.activeDiscountCents, $cfg.basePriceCents),
      )
      expect(Verdict.isTrue(absInvariant)).toBe(true)

      const absPublish = Abstract.checkTransition(PricingConfig, PublishPricingRule)
      expect(Verdict.isTrue(absPublish)).toBe(true)

      const facts = Abstract.facts(PricingConfig)
      const rolloutNonNeg = Expr.judge(Ord.gte($cfg.rolloutPct, 0), {}, { facts })
      expect(Verdict.isTrue(rolloutNonNeg)).toBe(true)

      // Prove: Z3 / Zone proofs for invariant, transition, machine, and contract implementation
      const invProof = await Effect.runPromise(
        Prove.invariant(PricingConfig, Ord.lte($cfg.activeDiscountCents, $cfg.basePriceCents)),
      )
      expect(Verdict.isTrue(invProof)).toBe(true)

      const transProof = await Effect.runPromise(
        Prove.transition(PricingConfig, PublishPricingRule),
      )
      expect(Verdict.isTrue(transProof)).toBe(true)

      const machineProof = await Effect.runPromise(Prove.machine(PricingMachine))
      expect(machineProof.ok).toBe(true)
      expect(machineProof.startChecked).toBe(true)

      const implementsProof = await Effect.runPromise(
        Prove.implements(PublishPricingRuleContract, PublishPricingRule),
      )
      expect(Verdict.isTrue(implementsProof)).toBe(true)

      // Conformance: checkResidualizeSoundness, bundleVectors, and slotProblem
      const residReport = Conformance.checkResidualizeSoundness(
        betaFlagRuleV1,
        PortableEvalContext,
        env => ({ country: env.country, plan: env.plan }),
        { samples: 25, seed: 42 },
      )
      expect(residReport.ok).toBe(true)

      const flagBundle = await Effect.runPromise(
        Artifact.encodeExprBundle(betaFlagBundleRule, {
          env: { ctx: PortableEvalContext },
          profile: Language.safeIntK3,
        }),
      )
      const vectors = Conformance.bundleVectors(
        betaFlagBundleRule,
        flagBundle,
        sampleContexts.map(ctx => ({ ctx })),
      )
      expect(vectors).toHaveLength(sampleContexts.length)
      for (let i = 0; i < sampleContexts.length; i++) {
        const expected = Result.getOrThrow(Expr.evalResult(betaFlagRuleV1, sampleContexts[i]!))
        expect(vectors[i]!.expected).toEqual({ value: expected })
      }

      const emailSlot = flagBundle.slots.find(s => s.path.join('.') === 'ctx.email')!
      expect(Option.isNone(Conformance.slotProblem(emailSlot, 'alice@acme.io'))).toBe(true)
      expect(Option.isSome(Conformance.slotProblem(emailSlot, 'bad\0nul'))).toBe(true)

      // Tooling: pre-implementation open obligations (MK005 / Unimplemented)
      const preIndex = await Effect.runPromise(Tooling.makeIndex(PreImplementationDefinitions))
      const preObs = await Effect.runPromise(Tooling.obligations(preIndex))
      expect(preObs.counts.Unimplemented).toBeGreaterThanOrEqual(2)
      const preDiags = await Effect.runPromise(preIndex.diagnostics())
      expect(preDiags.some(d => d.code === 'MK005')).toBe(true)

      // Tooling: post-implementation context, obligations, and ToolingVerify.verify
      const postIndex = await Effect.runPromise(Tooling.makeIndex(PostImplementationDefinitions))
      const ctxReport = await Effect.runPromise(Tooling.context(postIndex, FlagRefs.publish))
      expect(ctxReport.kind).toBe('transition')

      const postObs = await Effect.runPromise(Tooling.obligations(postIndex))
      expect(postObs.counts.Unimplemented).toBe(0)
      expect(postObs.counts.Refuted).toBe(0)

      const verifyReport = await Effect.runPromise(
        ToolingVerify.verify(postIndex, { timeoutMs: 5_000 }),
      )
      expect(verifyReport.ok).toBe(true)
      expect(verifyReport.exitCode).toBe(0)

      // Tooling: semanticDiff across rule revisions (v1 -> v2)
      const manifestV1 = await Effect.runPromise(Tooling.manifest(PostImplementationDefinitions))
      const manifestV2 = await Effect.runPromise(Tooling.manifest(RevisedDefinitions))
      const diff = Tooling.semanticDiff(manifestV1, manifestV2)
      expect(diff.changed.length).toBeGreaterThan(0)
      expect(diff.changed.some(id => id.includes('betaFlag'))).toBe(true)
    })
  })
})
