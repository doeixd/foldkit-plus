import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { and, eq } from 'drizzle-orm'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Rows from '@doeixd/metakit/aggregates'
import * as RowsSql from '@doeixd/metakit/aggregates/sql'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Compile from '@doeixd/metakit/compile'
import * as CompileStored from '@doeixd/metakit/compile/stored'
import { Decimal, Money } from '@doeixd/metakit/domain'
import * as Drizzle from '@doeixd/metakit-drizzle'
import * as Expr from '@doeixd/metakit/expr'
import * as History from '@doeixd/metakit/history'
import * as Journal from '@doeixd/metakit/journal'
import * as Visible from '@doeixd/metakit/journal/visible'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Loadables from '@doeixd/metakit/loadables'
import * as Lowered from '@doeixd/metakit/lowered'
import * as LoweredObserved from '@doeixd/metakit/lowered/observed'
import * as Machine from '@doeixd/metakit/machine'
import * as Num from '@doeixd/metakit/num'
import * as Ord from '@doeixd/metakit/ord'
import * as Path from '@doeixd/metakit/path'
import * as Prove from '@doeixd/metakit/prove'
import * as Sql from '@doeixd/metakit/sql'
import * as SqlStored from '@doeixd/metakit/sql/stored'
import * as Tooling from '@doeixd/metakit/tooling'
import * as ToolingVerify from '@doeixd/metakit/tooling/verify'
import * as Transition from '@doeixd/metakit/transition'
import * as Verdict from '@doeixd/metakit/verdict'
import * as Vite from '@doeixd/metakit/vite'
import {
  AddItem,
  SqlAddItem,
  AddItemContract,
  ApplyDiscount,
  SqlApplyDiscount,
  ApplyDiscountContract,
  Cart,
  CartBase,
  CartLine,
  CartLines,
  CartMachine,
  CartRefs,
  Checkout,
  CheckoutContract,
  ClientAddItem,
  ClientCartMachine,
  PostImplementationDefinitions,
  PreImplementationDefinitions,
  Usd,
  addItemContractHistory,
  allLinesInStockAgg,
  anyTaxableLineAgg,
  basketAllInStockExpr,
  basketFindSku,
  basketHasTaxableExpr,
  basketMaxUnitPriceExpr,
  basketSubtotalExpr,
  basketTaxableCountExpr,
  cartCouponOrDefault,
  cartEffectiveTierRatePct,
  cartEligibleForCheckout,
  cartEligibleForCheckoutBase,
  cartHappyHistory,
  cartHasCoupon,
  cartNetTotal,
  cartNetTotalBase,
  cartRefusalHistory,
  cartsPgTable,
  initialCart,
  lineSubtotalAgg,
  maxUnitPriceAgg,
  taxableLineCountAgg,
  tieredDiscountAmount,
} from '../src/dogfood-cart/index.js'

const sampleCarts: ReadonlyArray<Cart> = [
  initialCart,
  {
    id: 'cart-2',
    status: 'open',
    tier: 'gold',
    itemCount: 3,
    stockRemaining: 17,
    subtotalCents: 12_000,
    discountCents: 2_000,
    couponCode: 'GOLD20',
  },
  {
    id: 'cart-3',
    status: 'open',
    tier: 'standard',
    itemCount: 1,
    stockRemaining: 5,
    subtotalCents: 1_500,
    discountCents: 1_500,
    couponCode: 'FREE',
  },
  {
    id: 'cart-4',
    status: 'checked_out',
    tier: 'silver',
    itemCount: 2,
    stockRemaining: 8,
    subtotalCents: 5_000,
    discountCents: 500,
    couponCode: 'SAVE5',
  },
]

const sampleLines: ReadonlyArray<CartLine> = [
  { sku: 'sku-book', unitPriceCents: 2_500, quantity: 2, stockAvailable: 10, taxable: false },
  { sku: 'sku-mug', unitPriceCents: 1_200, quantity: 3, stockAvailable: 5, taxable: true },
  { sku: 'sku-lamp', unitPriceCents: 4_800, quantity: 1, stockAvailable: 2, taxable: true },
]

const snakeColumn = (segments: ReadonlyArray<string>) =>
  segments
    .join('_')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()

describe('W11 Cold Build 1 — Shopping Cart', () => {
  describe('1. Domain, Aggregates, Arr folds, and Contract-first transitions', () => {
    it('evaluates Money/Decimal tiered discounts, Opt helpers, and Arr.keyed folds', () => {
      // Gold tier uses Decimal rate (15% of $12.35 = 185.25 -> 185 cents banker's rounding)
      const goldDisc = Expr.eval(tieredDiscountAmount, {
        net: Money.minor(Usd, 12_35),
        discountRate: Decimal.units(15, 2),
        tier: 'gold',
      })
      expect(goldDisc).toBe(185)
      expect(Money.format(Usd, goldDisc)).toBe('1.85 USD')

      // Silver tier uses fixed 10% (10% of $12.35 = 123.5 -> 124 cents half-even)
      const silverDisc = Expr.eval(tieredDiscountAmount, {
        net: Money.minor(Usd, 12_35),
        discountRate: Decimal.units(25, 2),
        tier: 'silver',
      })
      expect(silverDisc).toBe(124)

      // Standard tier gets 0
      const stdDisc = Expr.eval(tieredDiscountAmount, {
        net: Money.minor(Usd, 12_35),
        discountRate: Decimal.units(25, 2),
        tier: 'standard',
      })
      expect(stdDisc).toBe(0)

      // Opt & OrderedEnum expressions over Cart
      expect(Expr.eval(cartHasCoupon, initialCart)).toBe(false)
      expect(Expr.eval(cartCouponOrDefault, initialCart)).toBe('NONE')
      expect(Expr.eval(cartEffectiveTierRatePct, sampleCarts[1]!)).toBe(20)
      expect(Expr.eval(cartHasCoupon, sampleCarts[1]!)).toBe(true)
      expect(Expr.eval(cartCouponOrDefault, sampleCarts[1]!)).toBe('GOLD20')

      // Arr.keyed basket folds match Rows.evaluate aggregates
      const heldLines = Keyed.make(CartLines, sampleLines)
      const basket = { cartId: 'b-1', tier: 'silver' as const, lines: heldLines }

      expect(Expr.eval(basketSubtotalExpr, basket)).toBe(
        Rows.evaluate(lineSubtotalAgg, sampleLines),
      )
      expect(Expr.eval(basketSubtotalExpr, basket)).toBe(13_400)
      expect(Expr.eval(basketAllInStockExpr, basket)).toBe(
        Rows.evaluate(allLinesInStockAgg, sampleLines),
      )
      expect(Expr.eval(basketAllInStockExpr, basket)).toBe(true)
      expect(Expr.eval(basketHasTaxableExpr, basket)).toBe(
        Rows.evaluate(anyTaxableLineAgg, sampleLines),
      )
      expect(Expr.eval(basketTaxableCountExpr, basket)).toBe(
        Rows.evaluate(taxableLineCountAgg, sampleLines),
      )
      expect(Expr.eval(basketMaxUnitPriceExpr, basket)).toBe(
        Option.getOrNull(Rows.evaluate(maxUnitPriceAgg, sampleLines)),
      )
      expect(Expr.eval(basketFindSku('sku-mug'), basket)?.unitPriceCents).toBe(1_200)
      expect(Expr.eval(basketFindSku('sku-missing'), basket)).toBeNull()

      // Incremental aggregate deltas agree with full evaluation
      const extraLine: CartLine = {
        sku: 'sku-pen',
        unitPriceCents: 300,
        quantity: 4,
        stockAvailable: 20,
        taxable: true,
      }
      const afterInsert = Rows.apply(
        lineSubtotalAgg,
        Rows.evaluate(lineSubtotalAgg, sampleLines),
        Rows.insertDelta(lineSubtotalAgg, extraLine),
      )
      expect(afterInsert).toBe(Rows.evaluate(lineSubtotalAgg, [...sampleLines, extraLine]))

      const updatedMug: CartLine = { ...sampleLines[1]!, quantity: 5 }
      const afterUpdate = Rows.apply(
        lineSubtotalAgg,
        Rows.evaluate(lineSubtotalAgg, sampleLines),
        Rows.updateDelta(lineSubtotalAgg, sampleLines[1]!, updatedMug),
      )
      expect(afterUpdate).toBe(
        Rows.evaluate(lineSubtotalAgg, [sampleLines[0]!, updatedMug, sampleLines[2]!]),
      )

      const afterDelete = Rows.apply(
        lineSubtotalAgg,
        Rows.evaluate(lineSubtotalAgg, sampleLines),
        Rows.deleteDelta(lineSubtotalAgg, sampleLines[0]!),
      )
      expect(afterDelete).toBe(Rows.evaluate(lineSubtotalAgg, sampleLines.slice(1)))
    })

    it('enforces contract-first type safety and verifies authored histories', async () => {
      // A body-less Transition.contract must be a compile-time error to pass to Transition.step
      const _verifyUnimplementedRejected = () => {
        // @ts-expect-error — unimplemented TransitionContract cannot be stepped
        return Transition.step(AddItemContract, initialCart, { quantity: 1, unitPriceCents: 100 })
      }
      void _verifyUnimplementedRejected

      // Verify contract history against AddItem
      const contractRun = await Effect.runPromise(
        History.verifyContract(AddItemContract, AddItem, addItemContractHistory),
      )
      expect(History.passed(contractRun)).toBe(true)

      // Verify happy and refusal machine histories
      const happyRun = await Effect.runPromise(
        History.verify(CartMachine, cartHappyHistory, History.runner),
      )
      expect(History.passed(happyRun)).toBe(true)

      const refusalRun = await Effect.runPromise(
        History.verify(CartMachine, cartRefusalHistory, History.runner),
      )
      expect(History.passed(refusalRun)).toBe(true)

      // Affordances on initial cart: AddItem pending/available, Checkout disabled
      const aff = Machine.affordances(CartMachine, initialCart)
      expect(aff.disabled).toContain('Checkout')
      expect(aff.disabled).toContain('ApplyDiscount')
    })
  })

  describe('2. Persistence & Caching (PGlite, node:sqlite, Drizzle, /aggregates/sql, /sql/stored, /compile/stored)', () => {
    it('matches Expr.evalResult, Rows.evaluate, and Transition.step on PGlite, node:sqlite, and Drizzle', async () => {
      const pgCheck = Result.getOrThrow(
        Sql.toCheck(Cart, { dialect: 'postgres', column: snakeColumn }),
      )
      const sqCheck = Result.getOrThrow(Sql.toCheck(Cart, { dialect: 'sqlite' }))

      // 1. Setup PGlite
      const pglite = new PGlite()
      await pglite.exec(`
        CREATE TABLE carts (
          id TEXT PRIMARY KEY,
          status TEXT NOT NULL,
          tier TEXT NOT NULL,
          item_count INTEGER NOT NULL,
          stock_remaining INTEGER NOT NULL,
          subtotal_cents INTEGER NOT NULL,
          discount_cents INTEGER NOT NULL,
          coupon_code TEXT,
          ${pgCheck}
        );
        CREATE TABLE cart_lines (
          sku TEXT PRIMARY KEY,
          unit_price_cents INTEGER NOT NULL,
          quantity INTEGER NOT NULL,
          stock_available INTEGER NOT NULL,
          taxable BOOLEAN NOT NULL
        );
      `)

      for (const c of sampleCarts) {
        await pglite.query(
          `INSERT INTO carts (id, status, tier, item_count, stock_remaining, subtotal_cents, discount_cents, coupon_code)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            c.id,
            c.status,
            c.tier,
            c.itemCount,
            c.stockRemaining,
            c.subtotalCents,
            c.discountCents,
            c.couponCode,
          ],
        )
      }

      // Invalid cart violating discount_cents <= subtotal_cents must be rejected by Postgres CHECK
      await expect(
        pglite.query(
          `INSERT INTO carts (id, status, tier, item_count, stock_remaining, subtotal_cents, discount_cents, coupon_code)
           VALUES ('bad', 'open', 'standard', 1, 10, 1000, 1500, NULL)`,
        ),
      ).rejects.toThrow()

      for (const l of sampleLines) {
        await pglite.query(
          `INSERT INTO cart_lines (sku, unit_price_cents, quantity, stock_available, taxable)
           VALUES ($1, $2, $3, $4, $5)`,
          [l.sku, l.unitPriceCents, l.quantity, l.stockAvailable, l.taxable],
        )
      }

      // 2. Setup node:sqlite
      const sqlite = new DatabaseSync(':memory:')
      sqlite.exec(`
        CREATE TABLE carts (
          id TEXT PRIMARY KEY,
          status TEXT NOT NULL,
          tier TEXT NOT NULL,
          itemCount INTEGER NOT NULL,
          stockRemaining INTEGER NOT NULL,
          subtotalCents INTEGER NOT NULL,
          discountCents INTEGER NOT NULL,
          couponCode TEXT,
          ${sqCheck}
        );
        CREATE TABLE cart_lines (
          sku TEXT PRIMARY KEY,
          unitPriceCents INTEGER NOT NULL,
          quantity INTEGER NOT NULL,
          stockAvailable INTEGER NOT NULL,
          taxable INTEGER NOT NULL
        );
      `)

      const insertCart = sqlite.prepare(
        `INSERT INTO carts (id, status, tier, itemCount, stockRemaining, subtotalCents, discountCents, couponCode)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      for (const c of sampleCarts) {
        insertCart.run(
          c.id,
          c.status,
          c.tier,
          c.itemCount,
          c.stockRemaining,
          c.subtotalCents,
          c.discountCents,
          c.couponCode,
        )
      }

      // Invalid cart violating discountCents <= subtotalCents must be rejected by SQLite CHECK
      expect(() => insertCart.run('bad', 'open', 'standard', 1, 10, 1000, 1500, null)).toThrow()

      const insertLine = sqlite.prepare(
        `INSERT INTO cart_lines (sku, unitPriceCents, quantity, stockAvailable, taxable)
         VALUES (?, ?, ?, ?, ?)`,
      )
      for (const l of sampleLines) {
        insertLine.run(l.sku, l.unitPriceCents, l.quantity, l.stockAvailable, l.taxable ? 1 : 0)
      }

      const dbPg = drizzlePg({ client: pglite })

      // 3. Probe Sql.toWhere & Drizzle.toWhere parity
      const expectedEligibleIds = sampleCarts
        .filter(c => {
          const res = Expr.evalResult(cartEligibleForCheckout, c)
          return Result.isSuccess(res) && res.success === true
        })
        .map(c => c.id)
        .sort()

      const pgWhere = Result.getOrThrow(
        Sql.toWhere(cartEligibleForCheckout, {
          dialect: 'postgres',
          rowPrefix: Path.root(),
          column: snakeColumn,
        }),
      )
      const pgEligible = await pglite.query<{ id: string }>(
        `SELECT id FROM carts WHERE ${pgWhere.text} ORDER BY id`,
        [...pgWhere.params],
      )
      expect(pgEligible.rows.map(r => r.id)).toEqual(expectedEligibleIds)

      const sqWhere = Result.getOrThrow(
        Sql.toWhere(cartEligibleForCheckout, {
          dialect: 'sqlite',
          rowPrefix: Path.root(),
        }),
      )
      const IdRows = Schema.Array(Schema.Struct({ id: Schema.String }))
      const sqEligible = Schema.decodeUnknownSync(IdRows)(
        sqlite
          .prepare(`SELECT id FROM carts WHERE ${sqWhere.text} ORDER BY id`)
          .all(...sqWhere.params),
      )
      expect(sqEligible.map(r => r.id)).toEqual(expectedEligibleIds)

      const drWhere = Result.getOrThrow(
        Drizzle.toWhere(cartEligibleForCheckout, cartsPgTable, {
          dialect: 'postgres',
          rowPrefix: Path.root(),
        }),
      )
      const drEligible = await dbPg
        .select({ id: cartsPgTable.id })
        .from(cartsPgTable)
        .where(drWhere)
      expect(drEligible.map(r => r.id).sort()).toEqual(expectedEligibleIds)

      // 4. Probe Sql.toValue parity
      const pgVal = Result.getOrThrow(
        Sql.toValue(cartNetTotal, {
          dialect: 'postgres',
          rowPrefix: Path.root(),
          column: snakeColumn,
        }),
      )
      const pgNetRows = await pglite.query<{ id: string; net: number }>(
        `SELECT id, (${pgVal.text}) AS net FROM carts ORDER BY id`,
        [...pgVal.params],
      )
      for (const row of pgNetRows.rows) {
        const cart = sampleCarts.find(c => c.id === row.id)!
        expect(Number(row.net)).toBe(Result.getOrThrow(Expr.evalResult(cartNetTotal, cart)))
      }

      const sqVal = Result.getOrThrow(
        Sql.toValue(cartNetTotal, {
          dialect: 'sqlite',
          rowPrefix: Path.root(),
        }),
      )
      const NetRows = Schema.Array(Schema.Struct({ id: Schema.String, net: Schema.Number }))
      const sqNetRows = Schema.decodeUnknownSync(NetRows)(
        sqlite
          .prepare(`SELECT id, (${sqVal.text}) AS net FROM carts ORDER BY id`)
          .all(...sqVal.params),
      )
      for (const row of sqNetRows) {
        const cart = sampleCarts.find(c => c.id === row.id)!
        expect(row.net).toBe(Result.getOrThrow(Expr.evalResult(cartNetTotal, cart)))
      }

      // 5. Probe RowsSql.toSql on PGlite and node:sqlite against Rows.evaluate
      const aggCases = [
        {
          name: 'lineSubtotal',
          agg: lineSubtotalAgg,
          expected: Rows.evaluate(lineSubtotalAgg, sampleLines),
          isBool: false,
        },
        {
          name: 'taxableLineCount',
          agg: taxableLineCountAgg,
          expected: Rows.evaluate(taxableLineCountAgg, sampleLines),
          isBool: false,
        },
        {
          name: 'allLinesInStock',
          agg: allLinesInStockAgg,
          expected: Rows.evaluate(allLinesInStockAgg, sampleLines),
          isBool: true,
        },
        {
          name: 'anyTaxableLine',
          agg: anyTaxableLineAgg,
          expected: Rows.evaluate(anyTaxableLineAgg, sampleLines),
          isBool: true,
        },
        {
          name: 'maxUnitPrice',
          agg: maxUnitPriceAgg,
          expected: Option.getOrNull(Rows.evaluate(maxUnitPriceAgg, sampleLines)),
          isBool: false,
        },
      ] as const

      for (const c of aggCases) {
        const pgAgg = Result.getOrThrow(
          RowsSql.toSql(c.agg, { dialect: 'postgres', column: snakeColumn }),
        )
        const pgSelect = Option.isSome(pgAgg.refused)
          ? `SELECT (${pgAgg.value.text}) AS val, (${pgAgg.refused.value.text}) AS ref FROM cart_lines`
          : `SELECT (${pgAgg.value.text}) AS val, FALSE AS ref FROM cart_lines`
        const pgParams = Option.isSome(pgAgg.refused)
          ? [...pgAgg.value.params, ...pgAgg.refused.value.params]
          : [...pgAgg.value.params]
        const pgRes = await pglite.query<{ val: unknown; ref: boolean }>(pgSelect, pgParams)
        expect(pgRes.rows[0]!.ref).toBe(false)
        expect(c.isBool ? Boolean(pgRes.rows[0]!.val) : Number(pgRes.rows[0]!.val)).toBe(c.expected)

        const sqAgg = Result.getOrThrow(
          RowsSql.toSql(c.agg, {
            dialect: 'sqlite',
            sqliteSum: { maxRows: 1_000, maxAbsContribution: 10_000_000 },
          }),
        )
        const sqSelect = Option.isSome(sqAgg.refused)
          ? `SELECT (${sqAgg.value.text}) AS val, (${sqAgg.refused.value.text}) AS ref FROM cart_lines`
          : `SELECT (${sqAgg.value.text}) AS val, 0 AS ref FROM cart_lines`
        const sqParams = Schema.decodeUnknownSync(
          Schema.Array(Schema.Union([Schema.String, Schema.Number, Schema.Null])),
        )(
          Option.isSome(sqAgg.refused)
            ? [...sqAgg.value.params, ...sqAgg.refused.value.params]
            : [...sqAgg.value.params],
        )
        const AggRow = Schema.Struct({ val: Schema.Unknown, ref: Schema.Number })
        const sqRow = Schema.decodeUnknownSync(AggRow)(sqlite.prepare(sqSelect).get(...sqParams))
        expect(sqRow.ref).toBe(0)
        expect(c.isBool ? Boolean(sqRow.val) : Number(sqRow.val)).toBe(c.expected)
      }

      // 6. Probe Sql.toUpdate & Drizzle.toUpdate parity against Transition.step
      const addInput = { quantity: 3, unitPriceCents: 2_000 }
      const expectedStep = Result.getOrThrow(Transition.step(AddItem, initialCart, addInput)).state

      const declaredAddItem = Sql.toUpdate('carts', AddItem, addInput, { dialect: 'postgres' })
      expect(Result.isFailure(declaredAddItem)).toBe(true)
      if (Result.isFailure(declaredAddItem))
        expect(declaredAddItem.failure.message).toContain(
          'the emit of "ItemAdded": SQL cannot check placement',
        )
      const pgUpd = Result.getOrThrow(
        Sql.toUpdate('carts', SqlAddItem, addInput, {
          dialect: 'postgres',
          column: snakeColumn,
          whereId: { field: s => s.id, value: 'cart-1' },
        }),
      )
      await pglite.query(pgUpd.text, [...pgUpd.params])
      const pgAfter = await pglite.query<{
        item_count: number
        stock_remaining: number
        subtotal_cents: number
      }>(`SELECT item_count, stock_remaining, subtotal_cents FROM carts WHERE id = 'cart-1'`)
      expect(pgAfter.rows[0]).toEqual({
        item_count: expectedStep.itemCount,
        stock_remaining: expectedStep.stockRemaining,
        subtotal_cents: expectedStep.subtotalCents,
      })

      const sqUpd = Result.getOrThrow(
        Sql.toUpdate('carts', SqlAddItem, addInput, {
          dialect: 'sqlite',
          whereId: { field: s => s.id, value: 'cart-1' },
        }),
      )
      sqlite.prepare(sqUpd.text).run(...sqUpd.params)
      const SqCartRow = Schema.Struct({
        itemCount: Schema.Number,
        stockRemaining: Schema.Number,
        subtotalCents: Schema.Number,
      })
      const sqAfter = Schema.decodeUnknownSync(SqCartRow)(
        sqlite
          .prepare(`SELECT itemCount, stockRemaining, subtotalCents FROM carts WHERE id = 'cart-1'`)
          .get(),
      )
      expect(sqAfter).toEqual({
        itemCount: expectedStep.itemCount,
        stockRemaining: expectedStep.stockRemaining,
        subtotalCents: expectedStep.subtotalCents,
      })

      // Drizzle.toUpdate on cart-2 (apply discount)
      const discInput = { discountCents: 3_000, couponCode: 'VIP30' }
      const expectedDisc = Result.getOrThrow(
        Transition.step(ApplyDiscount, sampleCarts[1]!, discInput),
      ).state
      const declaredApplyDiscount = Sql.toUpdate('carts', ApplyDiscount, discInput, {
        dialect: 'postgres',
      })
      expect(Result.isFailure(declaredApplyDiscount)).toBe(true)
      if (Result.isFailure(declaredApplyDiscount))
        expect(declaredApplyDiscount.failure.message).toContain(
          'the emit of "DiscountApplied": SQL cannot check placement',
        )
      const drUpd = Result.getOrThrow(
        Drizzle.toUpdate(SqlApplyDiscount, discInput, cartsPgTable, {
          dialect: 'postgres',
        }),
      )
      await dbPg
        .update(cartsPgTable)
        .set(drUpd.set)
        .where(and(eq(cartsPgTable.id, 'cart-2'), drUpd.where))
      const drAfter = await pglite.query<{ discount_cents: number; coupon_code: string | null }>(
        `SELECT discount_cents, coupon_code FROM carts WHERE id = 'cart-2'`,
      )
      expect(drAfter.rows[0]).toEqual({
        discount_cents: expectedDisc.discountCents,
        coupon_code: expectedDisc.couponCode,
      })

      // Refused out-of-stock Sql.toUpdate leaves cart-1 unchanged on both PGlite and node:sqlite
      const overStockInput = { quantity: 50, unitPriceCents: 1_000 }
      const refOverStock = Transition.step(AddItem, expectedStep, overStockInput)
      expect(Result.isFailure(refOverStock)).toBe(true)

      const pgNoopUpd = Result.getOrThrow(
        Sql.toUpdate('carts', SqlAddItem, overStockInput, {
          dialect: 'postgres',
          column: snakeColumn,
          whereId: { field: s => s.id, value: 'cart-1' },
        }),
      )
      await pglite.query(pgNoopUpd.text, [...pgNoopUpd.params])
      const pgStillSame = await pglite.query<{ stock_remaining: number }>(
        `SELECT stock_remaining FROM carts WHERE id = 'cart-1'`,
      )
      expect(pgStillSame.rows[0]?.stock_remaining).toBe(expectedStep.stockRemaining)

      const sqNoopUpd = Result.getOrThrow(
        Sql.toUpdate('carts', SqlAddItem, overStockInput, {
          dialect: 'sqlite',
          whereId: { field: s => s.id, value: 'cart-1' },
        }),
      )
      sqlite.prepare(sqNoopUpd.text).run(...sqNoopUpd.params)
      const sqStillSame = Schema.decodeUnknownSync(
        Schema.Struct({ stockRemaining: Schema.Number }),
      )(sqlite.prepare(`SELECT stockRemaining FROM carts WHERE id = 'cart-1'`).get())
      expect(sqStillSame.stockRemaining).toBe(expectedStep.stockRemaining)

      // Drizzle.toCheck succeeds on Cart
      const drCheck = Result.getOrThrow(
        Drizzle.toCheck(Cart, cartsPgTable, { dialect: 'postgres' }),
      )
      expect(drCheck).toBeTruthy()

      sqlite.close()
      await pglite.close()
    }, 60_000)

    it('caches SQL and compiled JS in EvidenceStore and invalidates on rule edit', async () => {
      const storeLayer = Artifact.EvidenceStore.layerMemory

      const program = Effect.gen(function* () {
        // SqlStored: miss -> hit -> edit invalidation
        const s1 = yield* SqlStored.toWhere(cartEligibleForCheckout, {
          dialect: 'postgres',
          rowPrefix: Path.root(),
        })
        const s2 = yield* SqlStored.toWhere(cartEligibleForCheckout, {
          dialect: 'postgres',
          rowPrefix: Path.root(),
        })

        // Edited rule (threshold changed from > 0 to > 5) must miss cache
        const $c = Path.from(Cart)
        const editedRule = Ord.gt($c.itemCount, 5)
        const s3 = yield* SqlStored.toWhere(editedRule, {
          dialect: 'postgres',
          rowPrefix: Path.root(),
        })

        const val1 = yield* SqlStored.toValue(cartNetTotal, {
          dialect: 'postgres',
          rowPrefix: Path.root(),
        })
        const val2 = yield* SqlStored.toValue(cartNetTotal, {
          dialect: 'postgres',
          rowPrefix: Path.root(),
        })

        const upd1 = yield* SqlStored.toUpdate(
          'carts',
          SqlAddItem,
          { quantity: 1, unitPriceCents: 500 },
          { dialect: 'sqlite', whereId: { field: s => s.id, value: 'cart-1' } },
        )
        const upd2 = yield* SqlStored.toUpdate(
          'carts',
          SqlAddItem,
          { quantity: 1, unitPriceCents: 500 },
          { dialect: 'sqlite', whereId: { field: s => s.id, value: 'cart-1' } },
        )

        const chk1 = yield* SqlStored.toCheck(Cart, { dialect: 'sqlite' })
        const chk2 = yield* SqlStored.toCheck(Cart, { dialect: 'sqlite' })

        // CompileStored: miss -> hit -> edit invalidation
        const c1 = yield* CompileStored.expr(cartNetTotalBase)
        const c2 = yield* CompileStored.expr(cartNetTotalBase)
        const editedExpr = Num.add(Path.from(CartBase).subtotalCents, 100)
        const c3 = yield* CompileStored.expr(editedExpr)

        const t1 = yield* CompileStored.transition(ClientAddItem)
        const t2 = yield* CompileStored.transition(ClientAddItem)

        const m1 = yield* CompileStored.machine(ClientCartMachine)
        const m2 = yield* CompileStored.machine(ClientCartMachine)

        return { s1, s2, s3, val1, val2, upd1, upd2, chk1, chk2, c1, c2, c3, t1, t2, m1, m2 }
      }).pipe(Effect.provide(storeLayer))

      const res = await Effect.runPromise(program)
      expect(res.s1.reused).toBe(false)
      expect(res.s2.reused).toBe(true)
      expect(res.s2.sql).toEqual(res.s1.sql)
      expect(res.s3.reused).toBe(false)
      expect(res.s3.sql.text).not.toBe(res.s1.sql.text)

      expect(res.val1.reused).toBe(false)
      expect(res.val2.reused).toBe(true)
      expect(res.upd1.reused).toBe(false)
      expect(res.upd2.reused).toBe(true)

      expect(res.chk1.reused).toBe(false)
      expect(res.chk2.reused).toBe(true)

      expect(res.c1.reused).toBe(false)
      expect(res.c2.reused).toBe(true)
      expect(res.c3.reused).toBe(false)

      expect(res.t1.reused).toBe(false)
      expect(res.t2.reused).toBe(true)

      expect(res.m1.reused).toBe(false)
      expect(res.m2.reused).toBe(true)
    })
  })

  describe('3. Client Lowering, Observed Writes, Vite/Loadables, and Journal + Visible Optimistic Replay', () => {
    it('maintains parity across Compile, Lowered, LoweredObserved, Vite.loadables, and reference Transition.step', () => {
      // Compiled expressions agree with Expr.evalResult
      const compiledNet = Compile.expr(cartNetTotalBase)
      const compiledEligible = Compile.expr(cartEligibleForCheckoutBase)
      for (const c of sampleCarts) {
        expect(compiledNet(c)).toEqual({
          ok: true,
          value: Result.getOrThrow(Expr.evalResult(cartNetTotalBase, c)),
        })
        expect(compiledEligible(c)).toEqual({
          ok: true,
          value: Result.getOrThrow(Expr.evalResult(cartEligibleForCheckoutBase, c)),
        })
      }

      // Compiled transition & machine agree with reference
      const compiledAdd = Compile.transition(ClientAddItem)
      const compiledMachine = Compile.machine(ClientCartMachine)
      const compiledClient = Compile.machineClient(ClientCartMachine)

      const refAdd = Result.getOrThrow(
        Transition.step(ClientAddItem, initialCart, { quantity: 2, unitPriceCents: 1_500 }),
      )
      const compAddRes = compiledAdd(initialCart, { quantity: 2, unitPriceCents: 1_500 })
      expect(compAddRes.ok).toBe(true)
      if (compAddRes.ok) {
        expect(compAddRes.state).toEqual(refAdd.state)
        expect(compAddRes.emitted).toEqual(refAdd.emitted)
      }

      // Machine dispatch parity (admitted & refused)
      const compStep1 = compiledMachine(initialCart, {
        _tag: 'AddItem',
        input: { quantity: 2, unitPriceCents: 1_500 },
      })
      expect(compStep1.ok).toBe(true)
      const compRefused = compiledClient(initialCart, { _tag: 'Checkout', input: {} })
      expect(compRefused.ok).toBe(false)

      // Compile.source prints standalone ES module importing @doeixd/metakit/lowered
      const printed = Compile.source(compiledMachine)
      expect(printed).toContain('@doeixd/metakit/lowered')

      // Lowered scalar keyed table helper
      const table = Lowered.keyed('sku', sampleLines)
      expect(Keyed.toArray(Keyed.fromTable(table))).toHaveLength(sampleLines.length)
      expect(Lowered.rowOf(table, 'sku-mug')?.unitPriceCents).toBe(1_200)

      // LoweredObserved.applyObserved agrees with Machine.stepObserved and Machine.applyObserved
      const observedStep = Result.getOrThrow(
        Machine.stepObserved(CartMachine.transitions.AddItem, initialCart, {
          quantity: 2,
          unitPriceCents: 1_500,
        }),
      )
      const replayedByMachine = Machine.applyObserved(initialCart, observedStep.writes)
      const replayedByLowered = LoweredObserved.applyObserved(initialCart, observedStep.writes)
      expect(replayedByMachine).toEqual(observedStep.state)
      expect(replayedByLowered).toEqual(observedStep.state)

      // Vite.loadables plugin & Loadables.trusted
      const plugin = Vite.loadables({ store: false })
      expect(plugin.name).toBeTruthy()
      const addHash = Effect.runSync(Artifact.transitionHashes(ClientAddItem)).executable
      expect(Loadables.trusted(addHash)._tag).toBe('None')
    })

    it('replays and verifies Journal streams and handles VisibleModel optimistic updates + rollback', async () => {
      const storeLayer = Journal.memoryStore
      const streamId = Journal.stream('cart-1')
      const budget = { steps: 100, evaluations: 10_000 } as const

      const journalProgram = Effect.gen(function* () {
        const opened = yield* Journal.open(streamId, CartMachine, initialCart)
        const a1 = yield* Journal.append(
          streamId,
          CartMachine,
          { _tag: 'AddItem', input: { quantity: 3, unitPriceCents: 2_000 } },
          { expectedRevision: Journal.headRevision(opened) },
        )
        const a2 = yield* Journal.append(
          streamId,
          CartMachine,
          { _tag: 'ApplyDiscount', input: { discountCents: 1_000, couponCode: 'SAVE10' } },
          { expectedRevision: a1.revision },
        )
        const cp = yield* Journal.checkpoint(streamId, CartMachine)
        const replayed = yield* Journal.replay(streamId, { schema: CartMachine.stateSchema })
        const verified = yield* Journal.verify(streamId, CartMachine, { budget })
        return { opened, a1, a2, cp, replayed, verified }
      }).pipe(Effect.provide(storeLayer))

      const jRes = await Effect.runPromise(journalProgram)
      expect(Journal.passed(jRes.verified)).toBe(true)
      expect(jRes.replayed.state).toEqual(jRes.a2.state)

      // Reference Transition.step sequence matches Journal.replay
      const s1 = Result.getOrThrow(
        Transition.step(AddItem, initialCart, { quantity: 3, unitPriceCents: 2_000 }),
      ).state
      const s2 = Result.getOrThrow(
        Transition.step(ApplyDiscount, s1, { discountCents: 1_000, couponCode: 'SAVE10' }),
      ).state
      expect(jRes.replayed.state).toEqual(s2)

      // VisibleModel optimistic client updates, refusal rollback, rebase, and drop
      const v0 = Visible.make(CartMachine, initialCart, { baseRevision: 0 })
      const v1 = Result.getOrThrow(
        Visible.enqueue(v0, {
          id: 'i-1',
          command: {
            _tag: 'Sent',
            arm: 'AddItem',
            input: { quantity: 2, unitPriceCents: 1_500 },
            supplied: {},
          },
        }),
      )
      expect(v1.state.subtotalCents).toBe(3_000)
      expect(v1.pending).toHaveLength(1)

      // Enqueue an optimistic intent that violates guard (discount > subtotal) -> rejected/rolled back
      const v2 = Result.getOrThrow(
        Visible.enqueue(v1, {
          id: 'i-bad',
          command: {
            _tag: 'Sent',
            arm: 'ApplyDiscount',
            input: { discountCents: 9_000, couponCode: 'NOPE' },
            supplied: {},
          },
        }),
      )
      expect(v2.state.subtotalCents).toBe(3_000)
      expect(v2.state.discountCents).toBe(0)
      expect(v2.rejected.length).toBeGreaterThanOrEqual(1)

      // Rebase onto authoritative server snapshot where i-1 committed
      const v3 = Visible.rebase(v1, v1.state, 1, {
        confirmedIds: new Set(['i-1']),
      })
      expect(v3.pending).toHaveLength(0)
      expect(v3.state.subtotalCents).toBe(3_000)

      // Drop a pending intent rolls back to authoritative state
      const v4 = Result.getOrThrow(
        Visible.enqueue(v3, {
          id: 'i-drop',
          command: {
            _tag: 'Sent',
            arm: 'ApplyDiscount',
            input: { discountCents: 500, couponCode: 'TEMP' },
            supplied: {},
          },
        }),
      )
      expect(v4.state.discountCents).toBe(500)
      const v5 = Visible.drop(v4, 'i-drop')
      expect(v5.state.discountCents).toBe(0)
      expect(v5.pending).toHaveLength(0)
    })
  })

  describe('4. Prover, Abstract, and Tooling (Pre- and Post-Implementation)', () => {
    it('checks transitions via Abstract and proves invariants + contracts via Z3 Prove', async () => {
      // Abstract synchronous check
      const absAdd = Abstract.checkTransition(Cart, AddItem)
      const absDisc = Abstract.checkTransition(Cart, ApplyDiscount)
      const absChk = Abstract.checkTransition(Cart, Checkout)
      expect(Verdict.isFalse(absAdd)).toBe(false)
      expect(Verdict.isFalse(absDisc)).toBe(false)
      expect(Verdict.isFalse(absChk)).toBe(false)

      // Z3 Prove.machine: proves non-negative totals, discount <= subtotal, and stock bounds
      const machineProof = await Effect.runPromise(Prove.machine(CartMachine))
      expect(machineProof.ok).toBe(true)

      // Z3 Prove.implements: proves each implementation satisfies its contract
      const implAdd = await Effect.runPromise(Prove.implements(AddItemContract, AddItem))
      const implDisc = await Effect.runPromise(
        Prove.implements(ApplyDiscountContract, ApplyDiscount),
      )
      const implChk = await Effect.runPromise(Prove.implements(CheckoutContract, Checkout))
      expect(Verdict.isTrue(implAdd)).toBe(true)
      expect(Verdict.isTrue(implDisc)).toBe(true)
      expect(Verdict.isTrue(implChk)).toBe(true)
    })

    it('reports MK005 open obligations pre-implementation and proves all obligations post-implementation', async () => {
      // Pre-implementation: unimplemented contracts must appear as Unimplemented / MK005
      const preIndex = await Effect.runPromise(Tooling.makeIndex(PreImplementationDefinitions))
      const preObls = await Effect.runPromise(Tooling.obligations(preIndex))
      expect(preObls.counts.Unimplemented).toBeGreaterThanOrEqual(3)
      const preDiags = await Effect.runPromise(preIndex.diagnostics())
      expect(preDiags.some(d => d.code === 'MK005')).toBe(true)

      // Post-implementation: context, obligations, and ToolingVerify.verify
      const postIndex = await Effect.runPromise(Tooling.makeIndex(PostImplementationDefinitions))
      const ctx = await Effect.runPromise(Tooling.context(postIndex, CartRefs.machine))
      expect(ctx.kind).toBe('machine')

      const postObls = await Effect.runPromise(Tooling.obligations(postIndex))
      expect(postObls.counts.Unimplemented).toBe(0)
      expect(postObls.counts.Refuted).toBe(0)

      const verified = await Effect.runPromise(
        ToolingVerify.verify(postIndex, { timeoutMs: 5_000 }),
      )
      expect(verified.ok).toBe(true)
      expect(verified.obligations.counts.Refuted).toBe(0)
      expect(verified.obligations.counts.Unimplemented).toBe(0)
      expect(verified.obligations.counts.Proven).toBeGreaterThanOrEqual(3)

      // Semantic manifest & diff detects added implementations between pre and post
      const preManifest = await Effect.runPromise(Tooling.manifest(PreImplementationDefinitions))
      const postManifest = await Effect.runPromise(Tooling.manifest(PostImplementationDefinitions))
      const diff = Tooling.semanticDiff(preManifest, postManifest)
      expect(diff.added.length).toBeGreaterThanOrEqual(4)
    })
  })
})
