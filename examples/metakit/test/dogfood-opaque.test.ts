import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Compile from '@doeixd/metakit/compile'
import * as Expr from '@doeixd/metakit/expr'
import * as Graph from '@doeixd/metakit/graph'
import * as History from '@doeixd/metakit/history'
import * as Inspect from '@doeixd/metakit/inspect'
import * as Machine from '@doeixd/metakit/machine'
import * as Ord from '@doeixd/metakit/ord'
import * as Pairs from '@doeixd/metakit/pairs'
import * as Path from '@doeixd/metakit/path'
import * as Prove from '@doeixd/metakit/prove'
import * as Sql from '@doeixd/metakit/sql'
import * as Tooling from '@doeixd/metakit/tooling'
import * as ToolingVerify from '@doeixd/metakit/tooling/verify'
import * as Transition from '@doeixd/metakit/transition'
import * as Verdict from '@doeixd/metakit/verdict'
import {
  AddItem,
  AdjustLoyaltyContract,
  AdjustLoyaltyDeclarative,
  AdjustLoyaltyInput,
  AdjustLoyaltyOpaque,
  ApplyDiscountContract,
  ApplyDiscountDeclarative,
  ApplyDiscountInput,
  ApplyDiscountOpaque,
  Cart,
  CartWithOpaqueRefinement,
  Checkout,
  ClientApplyDiscountDeclarative,
  ClientApplyDiscountOpaque,
  ClientDeclarativeCartMachine,
  ClientMixedOpaqueCartMachine,
  DeclarativeCartMachine,
  DeclarativeDefinitions,
  MixedOpaqueCartMachine,
  MixedOpaqueDefinitions,
  OpaqueRefs,
  PreImplementationDefinitions,
  SneakyOpaque,
  applyDiscountContractHistory,
  cartEligibleForCheckout,
  cartEligibleForCheckoutBase,
  cartHasCoupon,
  cartNetTotal,
  cartNetTotalBase,
  cartTierDiscountCap,
  declarativeHappyHistory,
  initialCart,
  mixedCheckoutCheck,
  mixedOpaqueHappyHistory,
  opaqueDiscountCapNarrow,
  opaqueEligibilityBroad,
} from '../src/dogfood-opaque/index.js'

const sampleCarts: ReadonlyArray<Cart> = [
  initialCart,
  {
    id: 'cart-opaque-2',
    status: 'open',
    tier: 'gold',
    itemCount: 3,
    stockRemaining: 17,
    subtotalCents: 12_000,
    discountCents: 2_000,
    couponCode: 'GOLD20',
  },
  {
    id: 'cart-opaque-3',
    status: 'open',
    tier: 'standard',
    itemCount: 1,
    stockRemaining: 5,
    subtotalCents: 1_500,
    discountCents: 1_500,
    couponCode: 'FREE',
  },
  {
    id: 'cart-opaque-4',
    status: 'checked_out',
    tier: 'silver',
    itemCount: 2,
    stockRemaining: 8,
    subtotalCents: 5_000,
    discountCents: 500,
    couponCode: 'SAVE5',
  },
]

const openCartWithItems: Cart = {
  ...initialCart,
  itemCount: 2,
  stockRemaining: 18,
  subtotalCents: 3_000,
}

const snakeColumn = (segments: ReadonlyArray<string>) =>
  segments
    .join('_')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()

const historyBudget = { steps: 100, evaluations: 10_000 } as const

describe('W11 Cold Build 9 — Fallback with Opaque Transitions & Expressions', () => {
  describe('1. Reference execution, partial evaluation, and footprint enforcement', () => {
    it('evaluates declarative and opaque expressions identically via Expr.evalResult', () => {
      for (const cart of sampleCarts) {
        expect(Expr.evalResult(opaqueEligibilityBroad, cart)).toEqual(
          Expr.evalResult(cartEligibleForCheckout, cart),
        )
        expect(Expr.evalResult(mixedCheckoutCheck, cart)).toEqual(
          Expr.evalResult(cartEligibleForCheckout, cart),
        )
      }

      expect(Expr.evalResult(opaqueDiscountCapNarrow, sampleCarts[1]!)).toEqual(
        Result.succeed(12_000),
      )
      expect(Expr.evalResult(opaqueDiscountCapNarrow, sampleCarts[2]!)).toEqual(
        Result.succeed(1_000),
      )
      expect(Expr.evalResult(opaqueDiscountCapNarrow, sampleCarts[3]!)).toEqual(
        Result.succeed(5_000),
      )
    })

    it('widens Expr.reads, Expr.judge, Expr.residualize, and Expr.explain honestly for opaque expressions', () => {
      // Declarative reads are known.
      expect(Option.isSome(Expr.reads(cartEligibleForCheckout))).toBe(true)

      // Narrow opaque expr declares reads -> Option.some with declared paths.
      const narrowReads = Expr.reads(opaqueDiscountCapNarrow)
      expect(Option.isSome(narrowReads)).toBe(true)
      if (Option.isSome(narrowReads)) {
        expect(narrowReads.value.length).toBeGreaterThanOrEqual(2)
      }

      // Broad opaque expr declares no reads -> Option.none() (never empty list!).
      expect(Option.isNone(Expr.reads(opaqueEligibilityBroad))).toBe(true)
      expect(Option.isNone(Expr.reads(mixedCheckoutCheck))).toBe(true)

      // Expr.judge on partial env must NEVER claim a false True for opaque predicates.
      const broadPartialVerdict = Expr.judge(opaqueEligibilityBroad, { status: 'open' })
      expect(Verdict.isTrue(broadPartialVerdict)).toBe(false)
      expect(Verdict.isUnknown(broadPartialVerdict)).toBe(true)

      // In Bool.and(status == 'open', opaqueEligibilityBroad), when status is 'checked_out',
      // the left side is false, but because the right side is opaque (might refuse),
      // Bool.and is strict and must NOT silently claim True or drop a potential refusal.
      const mixedWhenClosed = Expr.judge(mixedCheckoutCheck, { status: 'checked_out' })
      expect(Verdict.isTrue(mixedWhenClosed)).toBe(false)

      // When all fields are known on an opaque predicate, Expr.judge must agree with evalResult.
      const broadOnClosed = Expr.judge(opaqueEligibilityBroad, sampleCarts[3]!)
      expect(Verdict.isTrue(broadOnClosed)).toBe(false)

      // Expr.residualize preserves opaque nodes without silently folding them away.
      const residual = Expr.residualize(mixedCheckoutCheck, { status: 'open' })
      expect(Option.isNone(Expr.reads(residual))).toBe(true)

      // Expr.explain on opaque predicate succeeds and never claims True on partial env.
      const explained = Expr.explain(opaqueEligibilityBroad, { status: 'open' })
      expect(Verdict.isTrue(explained.verdict)).toBe(false)
    })

    it('steps declarative and mixed-opaque machines identically and enforces opaque write footprints', () => {
      const decRes = Transition.step(ApplyDiscountDeclarative, openCartWithItems, {
        discountCents: 500,
        couponCode: 'SAVE5',
      })
      const opqRes = Transition.step(ApplyDiscountOpaque, openCartWithItems, {
        discountCents: 500,
        couponCode: 'SAVE5',
      })
      expect(Result.isSuccess(decRes)).toBe(true)
      expect(Result.isSuccess(opqRes)).toBe(true)
      if (Result.isSuccess(decRes) && Result.isSuccess(opqRes)) {
        expect(opqRes.success.state).toEqual(decRes.success.state)
      }

      const decLoy = Transition.step(AdjustLoyaltyDeclarative, openCartWithItems, {
        tier: 'gold',
        bonusDiscountCents: 750,
      })
      const opqLoy = Transition.step(AdjustLoyaltyOpaque, openCartWithItems, {
        tier: 'gold',
        bonusDiscountCents: 750,
      })
      expect(Result.isSuccess(decLoy)).toBe(true)
      expect(Result.isSuccess(opqLoy)).toBe(true)
      if (Result.isSuccess(decLoy) && Result.isSuccess(opqLoy)) {
        expect(opqLoy.success.state).toEqual(decLoy.success.state)
      }

      // Machine.affordances:
      // ApplyDiscountOpaque keeps its declarative guard -> still classified accurately!
      // AdjustLoyaltyOpaque has an opaque guard -> must be pending (Unknown), not available!
      const decAff = Machine.affordances(DeclarativeCartMachine, { status: 'open' })
      const opqAff = Machine.affordances(MixedOpaqueCartMachine, { status: 'open' })
      expect(decAff.available).not.toContain('AdjustLoyalty')
      expect(opqAff.available).not.toContain('AdjustLoyalty')
      expect(opqAff.pending).toContain('AdjustLoyalty')

      // Transition.can on opaque guard with partial state must be Unknown, never True.
      const canAdjustPartial = Transition.can(AdjustLoyaltyOpaque, { state: { status: 'open' } })
      expect(Verdict.isTrue(canAdjustPartial)).toBe(false)
      expect(Verdict.isUnknown(canAdjustPartial)).toBe(true)

      // Footprint enforcement: SneakyOpaque writes undeclared stockRemaining -> must fail/throw!
      let sneakyThrewOrRefused = false
      let sneakyMessage = ''
      try {
        const res = Transition.step(SneakyOpaque, openCartWithItems, {
          discountCents: 500,
          couponCode: null,
        })
        if (Result.isFailure(res)) {
          sneakyThrewOrRefused = true
          sneakyMessage = res.failure.message
        }
      } catch (err) {
        sneakyThrewOrRefused = true
        sneakyMessage = err instanceof Error ? err.message : String(err)
      }
      expect(sneakyThrewOrRefused).toBe(true)
      expect(sneakyMessage).toContain('stockRemaining')
    })

    it('verifies authored contract and machine histories on both declarative and mixed-opaque machines', async () => {
      // Contract-first safety: unimplemented TransitionContract cannot be stepped.
      const _verifyUnimplementedRejected = () => {
        // @ts-expect-error — unimplemented TransitionContract cannot be stepped
        return Transition.step(ApplyDiscountContract, openCartWithItems, {
          discountCents: 500,
          couponCode: 'SAVE5',
        })
      }
      void _verifyUnimplementedRejected

      const decContractReport = await Effect.runPromise(
        History.verifyContract(
          ApplyDiscountContract,
          ApplyDiscountDeclarative,
          applyDiscountContractHistory,
          { budget: historyBudget },
        ),
      )
      expect(History.passed(decContractReport)).toBe(true)

      // Same contract history also verifies against the opaque implementation!
      const opqContractReport = await Effect.runPromise(
        History.verifyContract(
          ApplyDiscountContract,
          ApplyDiscountOpaque,
          applyDiscountContractHistory,
          { budget: historyBudget },
        ),
      )
      expect(History.passed(opqContractReport)).toBe(true)

      const decReport = await Effect.runPromise(
        History.verify(DeclarativeCartMachine, declarativeHappyHistory, History.runner, {
          budget: historyBudget,
        }),
      )
      expect(History.passed(decReport)).toBe(true)

      const opqReport = await Effect.runPromise(
        History.verify(MixedOpaqueCartMachine, mixedOpaqueHappyHistory, History.runner, {
          budget: historyBudget,
        }),
      )
      expect(History.passed(opqReport)).toBe(true)
    })
  })

  describe('2. SQL reader audit on PGlite (PostgreSQL) and node:sqlite (SQLite)', () => {
    it('executes declarative SQL on PGlite & node:sqlite and refuses opaque expressions/transitions by name', async () => {
      const pg = new PGlite()
      const sqlite = new DatabaseSync(':memory:')

      try {
        const pgCheck = Result.getOrThrow(
          Sql.toCheck(Cart, { dialect: 'postgres', column: snakeColumn }),
        )
        const sqliteCheck = Result.getOrThrow(
          Sql.toCheck(Cart, { dialect: 'sqlite', column: snakeColumn }),
        )

        await pg.exec(`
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
        `)
        sqlite.exec(`
          CREATE TABLE carts (
            id TEXT PRIMARY KEY,
            status TEXT NOT NULL,
            tier TEXT NOT NULL,
            item_count INTEGER NOT NULL,
            stock_remaining INTEGER NOT NULL,
            subtotal_cents INTEGER NOT NULL,
            discount_cents INTEGER NOT NULL,
            coupon_code TEXT,
            ${sqliteCheck}
          );
        `)

        for (const cart of sampleCarts) {
          await pg.query(
            `INSERT INTO carts (id, status, tier, item_count, stock_remaining, subtotal_cents, discount_cents, coupon_code)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [
              cart.id,
              cart.status,
              cart.tier,
              cart.itemCount,
              cart.stockRemaining,
              cart.subtotalCents,
              cart.discountCents,
              cart.couponCode,
            ],
          )
          sqlite
            .prepare(
              `INSERT INTO carts (id, status, tier, item_count, stock_remaining, subtotal_cents, discount_cents, coupon_code)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .run(
              cart.id,
              cart.status,
              cart.tier,
              cart.itemCount,
              cart.stockRemaining,
              cart.subtotalCents,
              cart.discountCents,
              cart.couponCode,
            )
        }

        // Declarative WHERE agrees with reference on both dialects.
        const pgWhere = Result.getOrThrow(
          Sql.toWhere(cartEligibleForCheckout, {
            dialect: 'postgres',
            rowPrefix: Path.root(),
            column: snakeColumn,
          }),
        )
        const sqliteWhere = Result.getOrThrow(
          Sql.toWhere(cartEligibleForCheckout, {
            dialect: 'sqlite',
            rowPrefix: Path.root(),
            column: snakeColumn,
          }),
        )
        const expectedIds = sampleCarts
          .filter(c => Expr.eval(cartEligibleForCheckout, c) === true)
          .map(c => c.id)

        const pgRows = await pg.query<{ id: string }>(
          `SELECT id FROM carts WHERE ${pgWhere.text} ORDER BY id`,
          [...pgWhere.params],
        )
        const sqliteRows = sqlite
          .prepare(`SELECT id FROM carts WHERE ${sqliteWhere.text} ORDER BY id`)
          .all(...sqliteWhere.params)

        expect(pgRows.rows.map(r => r.id)).toEqual(expectedIds)
        expect(sqliteRows.map(r => r['id'])).toEqual(expectedIds)

        // Declarative UPDATE succeeds and runs on both dialects.
        const pgDecUpdate = Result.getOrThrow(
          Sql.toUpdate(
            'carts',
            ApplyDiscountDeclarative,
            { discountCents: 500, couponCode: 'PG5' },
            {
              dialect: 'postgres',
              column: snakeColumn,
              whereId: { field: s => s.id, value: 'cart-opaque-2' },
            },
          ),
        )
        const sqliteDecUpdate = Result.getOrThrow(
          Sql.toUpdate(
            'carts',
            ApplyDiscountDeclarative,
            { discountCents: 500, couponCode: 'SQLITE5' },
            {
              dialect: 'sqlite',
              column: snakeColumn,
              whereId: { field: s => s.id, value: 'cart-opaque-2' },
            },
          ),
        )
        await pg.query(pgDecUpdate.text, [...pgDecUpdate.params])
        sqlite.prepare(sqliteDecUpdate.text).run(...sqliteDecUpdate.params)

        // Opaque Schema CHECK refusal & toCheckPartial omission audit (both dialects).
        for (const dialect of ['postgres', 'sqlite'] as const) {
          const opqCheck = Sql.toCheck(CartWithOpaqueRefinement, { dialect, column: snakeColumn })
          expect(Result.isFailure(opqCheck)).toBe(true)
          if (Result.isFailure(opqCheck)) {
            expect(opqCheck.failure.message).toMatch(/opaque|customCartPolicy/i)
          }

          const partialCheck = Sql.toCheckPartial(CartWithOpaqueRefinement, {
            dialect,
            column: snakeColumn,
          })
          if (Result.isSuccess(partialCheck)) {
            expect(partialCheck.success.omitted.length).toBeGreaterThan(0)
          } else {
            expect(partialCheck.failure.message).toMatch(/opaque|customCartPolicy/i)
          }

          // Opaque WHERE & VALUE must refuse with LowerUnsupportedError naming the opaque expr.
          const opqWhere = Sql.toWhere(opaqueEligibilityBroad, {
            dialect,
            rowPrefix: Path.root(),
            column: snakeColumn,
          })
          expect(Result.isFailure(opqWhere)).toBe(true)
          if (Result.isFailure(opqWhere)) {
            expect(opqWhere.failure.message).toMatch(/externalEligibilityCheck|opaque/i)
          }

          const opqMixedWhere = Sql.toWhere(mixedCheckoutCheck, {
            dialect,
            rowPrefix: Path.root(),
            column: snakeColumn,
          })
          expect(Result.isFailure(opqMixedWhere)).toBe(true)
          if (Result.isFailure(opqMixedWhere)) {
            expect(opqMixedWhere.failure.message).toMatch(/externalEligibilityCheck|opaque/i)
          }

          const opqValue = Sql.toValue(opaqueDiscountCapNarrow, {
            dialect,
            rowPrefix: Path.root(),
            column: snakeColumn,
          })
          expect(Result.isFailure(opqValue)).toBe(true)
          if (Result.isFailure(opqValue)) {
            expect(opqValue.failure.message).toMatch(/externalDiscountCap|opaque/i)
          }

          // Opaque UPDATE must refuse for BOTH narrow and broad opaque transitions.
          const narrowUpdate = Sql.toUpdate(
            'carts',
            ApplyDiscountOpaque,
            { discountCents: 500, couponCode: 'SAVE5' },
            {
              dialect,
              column: snakeColumn,
              whereId: { field: s => s.id, value: 'cart-opaque-2' },
            },
          )
          expect(Result.isFailure(narrowUpdate)).toBe(true)
          if (Result.isFailure(narrowUpdate)) {
            expect(narrowUpdate.failure.message).toMatch(/ApplyDiscountOpaque|opaque/i)
          }

          const loyaltyInput: typeof AdjustLoyaltyInput.Type = {
            tier: 'gold',
            bonusDiscountCents: 750,
          }
          const broadUpdate = Sql.toUpdate('carts', AdjustLoyaltyOpaque, loyaltyInput, {
            dialect,
            column: snakeColumn,
            whereId: { field: s => s.id, value: 'cart-opaque-2' },
          })
          expect(Result.isFailure(broadUpdate)).toBe(true)
          if (Result.isFailure(broadUpdate)) {
            expect(broadUpdate.failure.message).toMatch(
              /AdjustLoyaltyOpaque|adjustLoyaltyGuard|opaque/i,
            )
          }
        }
      } finally {
        sqlite.close()
        await pg.close()
      }
    })
  })

  describe('3. Abstract checker audit (Interval & Zone)', () => {
    it('proves declarative invariants/transitions and honestly widens to Unknown for opaque ones', () => {
      // Declarative invariant: cartNetTotal >= 0 holds by Cart invariant (discountCents <= subtotalCents).
      const decInv = Abstract.checkInvariant(Cart, Ord.gte(cartNetTotal, 0))
      expect(Verdict.isTrue(decInv)).toBe(true)

      // Opaque invariant must NEVER be True and must explain why it is Unknown.
      const opqInv = Abstract.checkInvariant(Cart, opaqueEligibilityBroad)
      expect(Verdict.isTrue(opqInv)).toBe(false)
      expect(Verdict.isUnknown(opqInv)).toBe(true)
      if (Verdict.isUnknown(opqInv)) {
        expect(opqInv.reason).toMatch(/opaque|externalEligibilityCheck/i)
      }

      // Declarative transitions: ApplyDiscountDeclarative, AdjustLoyaltyDeclarative, Checkout.
      expect(Verdict.isTrue(Abstract.checkTransition(Cart, ApplyDiscountDeclarative))).toBe(true)
      expect(Verdict.isTrue(Abstract.checkTransition(Cart, AdjustLoyaltyDeclarative))).toBe(true)
      expect(Verdict.isTrue(Abstract.checkTransition(Cart, Checkout))).toBe(true)

      // Opaque transitions: MUST NOT claim True and must report non-empty Unknown reason!
      const narrowCheck = Abstract.checkTransition(Cart, ApplyDiscountOpaque)
      expect(Verdict.isTrue(narrowCheck)).toBe(false)
      expect(Verdict.isUnknown(narrowCheck)).toBe(true)
      if (Verdict.isUnknown(narrowCheck)) {
        expect(narrowCheck.reason.length).toBeGreaterThan(0)
      }

      const broadCheck = Abstract.checkTransition(Cart, AdjustLoyaltyOpaque)
      expect(Verdict.isTrue(broadCheck)).toBe(false)
      expect(Verdict.isUnknown(broadCheck)).toBe(true)
      if (Verdict.isUnknown(broadCheck)) {
        expect(broadCheck.reason.length).toBeGreaterThan(0)
      }

      // Abstract.checkGoal on written field vs untouched field:
      const narrowGoalPaths = Path.from(
        Schema.Struct({ state: Cart, input: ApplyDiscountInput, next: Cart }),
      )
      const broadGoalPaths = Path.from(
        Schema.Struct({ state: Cart, input: AdjustLoyaltyInput, next: Cart }),
      )

      // Written field (discountCents <= subtotalCents): MUST be Unknown for both opaque transitions.
      const narrowWrittenGoal = Abstract.checkGoal(Cart, ApplyDiscountOpaque, {
        goal: Ord.lte(narrowGoalPaths.next.discountCents, narrowGoalPaths.next.subtotalCents),
      })
      expect(Verdict.isTrue(narrowWrittenGoal)).toBe(false)
      expect(Verdict.isUnknown(narrowWrittenGoal)).toBe(true)

      const broadWrittenGoal = Abstract.checkGoal(Cart, AdjustLoyaltyOpaque, {
        goal: Ord.lte(broadGoalPaths.next.discountCents, broadGoalPaths.next.subtotalCents),
      })
      expect(Verdict.isTrue(broadWrittenGoal)).toBe(false)
      expect(Verdict.isUnknown(broadWrittenGoal)).toBe(true)

      // Broad AdjustLoyaltyOpaque writes [state] -> even stockRemaining >= 0 MUST be Unknown (never True)!
      const broadUntouchedGoal = Abstract.checkGoal(Cart, AdjustLoyaltyOpaque, {
        goal: Ord.gte(broadGoalPaths.next.stockRemaining, 0),
      })
      expect(Verdict.isTrue(broadUntouchedGoal)).toBe(false)
      expect(Verdict.isUnknown(broadUntouchedGoal)).toBe(true)
    })
  })

  describe('4. Prover (Z3) audit: Prove.invariant, Prove.transition, Prove.machine, Prove.implements', () => {
    it('proves DeclarativeCartMachine completely and degrades only opaque arms to Unknown in MixedOpaqueCartMachine', async () => {
      const decInv = await Effect.runPromise(Prove.invariant(Cart, Ord.gte(cartNetTotal, 0)))
      expect(Verdict.isTrue(decInv)).toBe(true)

      const opqInv = await Effect.runPromise(Prove.invariant(Cart, opaqueEligibilityBroad))
      expect(Verdict.isTrue(opqInv)).toBe(false)
      expect(Verdict.isUnknown(opqInv)).toBe(true)
      if (Verdict.isUnknown(opqInv)) {
        expect(opqInv.reason).toMatch(/opaque|externalEligibilityCheck/i)
      }

      // Baseline declarative machine: all 4 arms proved True!
      const decMachineReport = await Effect.runPromise(Prove.machine(DeclarativeCartMachine))
      expect(decMachineReport.ok).toBe(true)
      for (const entry of decMachineReport.entries) {
        expect(entry.status).toBe('proved')
        expect(Verdict.isTrue(entry.verdict)).toBe(true)
      }

      // Mixed opaque machine: declarative arms STAY proved; opaque arms degrade to undecided (Unknown)!
      const opqMachineReport = await Effect.runPromise(Prove.machine(MixedOpaqueCartMachine))
      expect(opqMachineReport.ok).toBe(false)
      const byTag = new Map(opqMachineReport.entries.map(e => [e.tag, e]))
      expect(byTag.get('AddItem')?.status).toBe('proved')
      expect(byTag.get('Checkout')?.status).toBe('proved')
      expect(byTag.get('ApplyDiscount')?.status).toBe('undecided')
      expect(byTag.get('AdjustLoyalty')?.status).toBe('undecided')
      expect(Verdict.isUnknown(byTag.get('ApplyDiscount')!.verdict)).toBe(true)
      expect(Verdict.isUnknown(byTag.get('AdjustLoyalty')!.verdict)).toBe(true)

      // Verify the human-readable format() names the undecided arms and why!
      const formatted = opqMachineReport.format()
      expect(formatted).toContain('ApplyDiscount')
      expect(formatted).toContain('AdjustLoyalty')

      // Explicit allowUnknown acknowledges the opaque arms and lets the rest of the machine pass.
      const allowedReport = await Effect.runPromise(
        Prove.machine(MixedOpaqueCartMachine, {
          allowUnknown: [
            [MixedOpaqueCartMachine.transitions.ApplyDiscount, 'external discount engine'],
            [MixedOpaqueCartMachine.transitions.AdjustLoyalty, 'external loyalty service'],
          ],
        }),
      )
      expect(allowedReport.ok).toBe(true)

      // Prove.implements: declarative implements contract (True), opaque degrades to Unknown!
      const decImpl = await Effect.runPromise(
        Prove.implements(ApplyDiscountContract, ApplyDiscountDeclarative),
      )
      expect(Verdict.isTrue(decImpl)).toBe(true)

      const opqImpl = await Effect.runPromise(
        Prove.implements(ApplyDiscountContract, ApplyDiscountOpaque),
      )
      expect(Verdict.isTrue(opqImpl)).toBe(false)
      expect(Verdict.isUnknown(opqImpl)).toBe(true)

      const broadImpl = await Effect.runPromise(
        Prove.implements(AdjustLoyaltyContract, AdjustLoyaltyOpaque),
      )
      expect(Verdict.isTrue(broadImpl)).toBe(false)
      expect(Verdict.isUnknown(broadImpl)).toBe(true)
    })
  })

  describe('5. Pairs audit (commutation, idempotence, walkPair, settle)', () => {
    it('never claims false commutation/idempotence for opaque arms and still walks them at runtime', () => {
      // Idempotence: ApplyDiscountDeclarative is idempotent (same input sets same fields),
      // while ApplyDiscountOpaque & AdjustLoyaltyOpaque MUST NOT claim True!
      const decIdemp = Pairs.idempotent(ApplyDiscountDeclarative)
      const narrowIdemp = Pairs.idempotent(ApplyDiscountOpaque)
      const broadIdemp = Pairs.idempotent(AdjustLoyaltyOpaque)

      expect(Verdict.isTrue(decIdemp)).toBe(true)
      expect(Verdict.isTrue(narrowIdemp)).toBe(false)
      expect(Verdict.isTrue(broadIdemp)).toBe(false)

      // Commutation with opaque arms: never false True.
      const commNarrow = Pairs.commutes(AddItem, ApplyDiscountOpaque)
      const commBroad = Pairs.commutes(AddItem, AdjustLoyaltyOpaque)
      expect(Verdict.isTrue(commNarrow)).toBe(false)
      expect(Verdict.isTrue(commBroad)).toBe(false)

      // Pairs.pairs on both machines: mixed opaque machine includes overlapping pairs with opaque arms.
      const decPairs = Pairs.pairs(DeclarativeCartMachine)
      const opqPairs = Pairs.pairs(MixedOpaqueCartMachine)
      expect(decPairs.length).toBeGreaterThan(0)
      expect(opqPairs.length).toBeGreaterThan(0)
      for (const pair of opqPairs) {
        if (pair.over.includes('ApplyDiscount') || pair.over.includes('AdjustLoyalty')) {
          expect(Verdict.isTrue(pair.verdict)).toBe(false)
          expect(pair.why.length).toBeGreaterThan(0)
        }
      }

      // Runtime walkPair still runs opaque transitions via Transition.step!
      const walkRes = Pairs.walkPair(
        MixedOpaqueCartMachine,
        [
          MixedOpaqueCartMachine.transitions.AddItem,
          MixedOpaqueCartMachine.transitions.ApplyDiscount,
        ],
        { seed: 7, runs: 25 },
      )
      expect(['Held', 'Broken']).toContain(walkRes._tag)

      // Settle produces evidence without crashing on opaque arms.
      const settled = Pairs.settle(MixedOpaqueCartMachine, {
        owner: 'dogfood.opaque',
        seed: 7,
        runs: 15,
      })
      expect(settled.owner).toBe('dogfood.opaque')
    })
  })

  describe('6. Compile audit (JS lowering refusal for opaque exprs, transitions, and machines)', () => {
    it('compiles declarative baseline and refuses opaque terms/arms with LowerUnsupportedError naming what was lost', () => {
      // Declarative expr compiles and matches Expr.evalResult.
      const compiledNet = Compile.expr(cartNetTotalBase)
      const compiledElig = Compile.expr(cartEligibleForCheckoutBase)
      for (const cart of sampleCarts) {
        const netRes = compiledNet(cart)
        expect(netRes.ok).toBe(true)
        if (netRes.ok) expect(netRes.value).toBe(Expr.eval(cartNetTotalBase, cart))

        const eligRes = compiledElig(cart)
        expect(eligRes.ok).toBe(true)
        if (eligRes.ok) expect(eligRes.value).toBe(Expr.eval(cartEligibleForCheckoutBase, cart))
      }

      // Declarative transition & machine over CartBase compile cleanly and run identically.
      const compiledTransition = Compile.transition(ClientApplyDiscountDeclarative)
      const compiledStep = compiledTransition(openCartWithItems, {
        discountCents: 500,
        couponCode: 'SAVE5',
      })
      expect(compiledStep.ok).toBe(true)

      const compiledMachine = Compile.machine(ClientDeclarativeCartMachine)
      const compiledAdd = compiledMachine(initialCart, {
        _tag: 'AddItem',
        input: { quantity: 2, unitPriceCents: 1_500 },
      })
      expect(compiledAdd.ok).toBe(true)

      // Opaque expressions must throw LowerUnsupportedError naming the opaque expr.
      expect(() => Compile.expr(opaqueDiscountCapNarrow)).toThrow(/externalDiscountCap|opaque/i)
      expect(() => Compile.expr(opaqueEligibilityBroad)).toThrow(/externalEligibilityCheck|opaque/i)
      expect(() => Compile.expr(mixedCheckoutCheck)).toThrow(/externalEligibilityCheck|opaque/i)

      // Opaque transition over unrefined CartBase must throw LowerUnsupportedError naming opaque.
      expect(() => Compile.transition(ClientApplyDiscountOpaque)).toThrow(
        /ClientApplyDiscountOpaque|opaque/i,
      )

      // Mixed-opaque machine over unrefined CartBase must throw LowerUnsupportedError naming the opaque arm.
      expect(() => Compile.machine(ClientMixedOpaqueCartMachine)).toThrow(
        /ApplyDiscount|ClientApplyDiscountOpaque|opaque/i,
      )

      // Opaque transitions over refined Cart also refuse (naming the state check or opaque term).
      expect(() => Compile.transition(ApplyDiscountOpaque)).toThrow(/opaque|state check/i)
      expect(() => Compile.transition(AdjustLoyaltyOpaque)).toThrow(
        /AdjustLoyaltyOpaque|adjustLoyaltyGuard|opaque|state check/i,
      )
    })
  })

  describe('7. Graph & footprint audit (precise narrow vs conservative broad widening)', () => {
    it('preserves narrow opaque footprints and widens broad/unknown footprints honestly', () => {
      const $ = Path.from(Cart)
      const decFootprints = Graph.footprints(DeclarativeCartMachine)
      const opqFootprints = Graph.footprints(MixedOpaqueCartMachine)

      // ApplyDiscountOpaque has Option.some reads.may and declared writes (discountCents, couponCode).
      const narrowFp = opqFootprints.ApplyDiscount
      expect(Option.isSome(narrowFp.reads.may)).toBe(true)
      const narrowWritePaths = Graph.writePaths(narrowFp.writes)
      expect(narrowWritePaths.length).toBeGreaterThan(0)

      // AdjustLoyaltyOpaque has Option.none() reads.may (due to opaque guard without reads) and whole-state write!
      const broadFp = opqFootprints.AdjustLoyalty
      expect(Option.isNone(broadFp.reads.may)).toBe(true)
      expect(Graph.exact(broadFp.reads)).toBe(false)
      const broadWritePaths = Graph.writePaths(broadFp.writes)
      expect(broadWritePaths.length).toBeGreaterThan(0)

      // Graph.readsOf on opaque exprs: narrow has Some(may), broad has None(may).
      const narrowExprReads = Graph.readsOf(opaqueDiscountCapNarrow, Cart)
      const broadExprReads = Graph.readsOf(opaqueEligibilityBroad, Cart)
      expect(Option.isSome(narrowExprReads.may)).toBe(true)
      expect(Option.isNone(broadExprReads.may)).toBe(true)
      expect(Graph.exact(broadExprReads)).toBe(false)

      // Graph.access on broad opaque expr MUST be Unknown (never Untouched!).
      expect(Graph.access(broadExprReads, $.stockRemaining, Cart)._tag).toBe('Unknown')

      // Graph.disjoint:
      // Narrow ApplyDiscountOpaque writes discountCents & couponCode, so it IS disjoint from stockRemaining!
      const stockReads = Graph.readsOf($.stockRemaining, Cart)
      const discountReads = Graph.readsOf($.discountCents, Cart)
      expect(Graph.disjoint(Graph.ofState(narrowFp).writes, stockReads)).toBe(true)
      expect(Graph.disjoint(Graph.ofState(narrowFp).writes, discountReads)).toBe(false)

      // Broad AdjustLoyaltyOpaque writes [state], so it is NOT disjoint from stockRemaining!
      expect(Graph.disjoint(Graph.ofState(broadFp).writes, stockReads)).toBe(false)
      expect(Graph.writesOverlapReads(Graph.ofState(broadFp).writes, stockReads)).toBe(true)

      // Broad opaque expr has unknown reads, so it is NOT disjoint from AddItem's writes!
      expect(Graph.disjoint(Graph.ofState(decFootprints.AddItem).writes, broadExprReads)).toBe(
        false,
      )

      // Graph.analyze: compare affectedBy between DeclarativeCartMachine and MixedOpaqueCartMachine.
      const bindings = {
        netTotal: cartNetTotal,
        hasCoupon: cartHasCoupon,
        stock: $.stockRemaining,
        tierCap: cartTierDiscountCap,
        opaqueCap: opaqueDiscountCapNarrow,
        opaqueElig: opaqueEligibilityBroad,
      }
      const decAnalysis = Graph.analyze(DeclarativeCartMachine, bindings)
      const opqAnalysis = Graph.analyze(MixedOpaqueCartMachine, bindings)

      // Narrow ApplyDiscountOpaque writes discountCents & couponCode: affects netTotal, hasCoupon, opaqueElig;
      // does NOT affect stock or tierCap!
      expect(opqAnalysis.affectedBy.ApplyDiscount).toContain('netTotal')
      expect(opqAnalysis.affectedBy.ApplyDiscount).toContain('hasCoupon')
      expect(opqAnalysis.affectedBy.ApplyDiscount).toContain('opaqueElig')
      expect(opqAnalysis.affectedBy.ApplyDiscount).not.toContain('stock')
      expect(opqAnalysis.affectedBy.ApplyDiscount).not.toContain('tierCap')

      // Broad AdjustLoyaltyOpaque writes [state]: conservatively affects EVERY binding!
      expect(opqAnalysis.affectedBy.AdjustLoyalty).toContain('stock')
      expect(opqAnalysis.affectedBy.AdjustLoyalty).toContain('netTotal')
      expect(opqAnalysis.affectedBy.AdjustLoyalty).toContain('hasCoupon')
      expect(opqAnalysis.affectedBy.AdjustLoyalty).toContain('tierCap')
      expect(opqAnalysis.affectedBy.AdjustLoyalty).toContain('opaqueCap')
      expect(opqAnalysis.affectedBy.AdjustLoyalty).toContain('opaqueElig')

      // Even in DeclarativeCartMachine, opaqueElig (unknown reads) is conservatively affected by every write!
      expect(decAnalysis.affectedBy.AddItem).toContain('opaqueElig')
    })
  })

  describe('8. Inspect audit (fieldSpecs and toJsonSchema with opaque refinements)', () => {
    it('preserves declarative field bounds and does not crash or fabricate bounds from opaque refinements', () => {
      const decSpecs = Inspect.fieldSpecs(Cart)
      const opqSpecs = Inspect.fieldSpecs(CartWithOpaqueRefinement)

      const decSubtotal = decSpecs.find(s => s.name === 'subtotalCents')
      const opqSubtotal = opqSpecs.find(s => s.name === 'subtotalCents')
      const opqStock = opqSpecs.find(s => s.name === 'stockRemaining')

      expect(Option.getOrUndefined(decSubtotal?.min ?? Option.none())).toBe(0)
      expect(Option.getOrUndefined(opqSubtotal?.min ?? Option.none())).toBe(0)
      expect(Option.getOrUndefined(opqStock?.min ?? Option.none())).toBe(0)
      expect(Option.getOrUndefined(opqStock?.max ?? Option.none())).toBe(10_000)

      const decJson = Inspect.toJsonSchema(Cart)
      const opqJson = Inspect.toJsonSchema(CartWithOpaqueRefinement)
      expect(decJson.properties).toBeDefined()
      expect(opqJson.properties).toBeDefined()
    })
  })

  describe('9. Tooling & ToolingVerify audit (pre-impl vs declarative vs mixed-opaque)', () => {
    it('tracks MK005 pre-impl obligations, compares context/obligations/verify/diff before and after opaque', async () => {
      // 1) Pre-implementation: all 4 contracts open as Unimplemented (MK005).
      const preIndex = await Effect.runPromise(Tooling.makeIndex(PreImplementationDefinitions))
      const preObligations = await Effect.runPromise(Tooling.obligations(preIndex))
      const preDiags = await Effect.runPromise(preIndex.diagnostics())
      expect(preObligations.counts.Unimplemented).toBeGreaterThanOrEqual(4)
      expect(preDiags.some(d => d.code === 'MK005')).toBe(true)

      // 2) Declarative baseline: index, context, obligations, manifest, verify.
      const decIndex = await Effect.runPromise(Tooling.makeIndex(DeclarativeDefinitions))
      const decContext = await Effect.runPromise(
        Tooling.context(decIndex, OpaqueRefs.applyDiscountDeclarative),
      )
      expect(decContext.kind).toBe('transition')

      const decVerify = await Effect.runPromise(
        ToolingVerify.verify(decIndex, { timeoutMs: 5_000 }),
      )
      expect(decVerify.ok).toBe(true)
      expect(decVerify.exitCode).toBe(0)

      // 3) Mixed-opaque: index, context, obligations, verify.
      const opqIndex = await Effect.runPromise(Tooling.makeIndex(MixedOpaqueDefinitions))
      const opqNarrowContext = await Effect.runPromise(
        Tooling.context(opqIndex, OpaqueRefs.applyDiscountOpaque),
      )
      const opqBroadContext = await Effect.runPromise(
        Tooling.context(opqIndex, OpaqueRefs.adjustLoyaltyOpaque),
      )
      expect(opqNarrowContext.kind).toBe('transition')
      expect(opqBroadContext.kind).toBe('transition')

      const opqObligations = await Effect.runPromise(Tooling.obligations(opqIndex))
      expect(opqObligations.counts.Unimplemented).toBe(0)

      const opqVerify = await Effect.runPromise(
        ToolingVerify.verify(opqIndex, { timeoutMs: 5_000 }),
      )
      // Mixed-opaque verify must NOT claim all claims are Proven; opaque arms must surface as Unknown/Unsupported!
      expect(
        opqVerify.obligations.counts.Unknown + opqVerify.obligations.counts.Unsupported,
      ).toBeGreaterThan(0)
      // Declarative arms (AddItem, Checkout) still prove!
      expect(opqVerify.obligations.counts.Proven).toBeGreaterThan(0)

      // 4) Manifest & semanticDiff between declarative and mixed-opaque:
      // Opaque definitions are unhashable -> verify manifest records them in `unhashable` instead of crashing!
      const decManifest = await Effect.runPromise(Tooling.manifest(DeclarativeDefinitions))
      const opqManifest = await Effect.runPromise(Tooling.manifest(MixedOpaqueDefinitions))
      expect(decManifest.unhashable.length).toBe(0)
      expect(opqManifest.unhashable.length).toBeGreaterThan(0)

      const diff = Tooling.semanticDiff(decManifest, opqManifest)
      expect(
        diff.added.length + diff.removed.length + diff.changed.length + diff.renamed.length,
      ).toBeGreaterThan(0)
    })
  })

  describe('10. Diagnostic clarity audit: every reader names what was lost', () => {
    it('verifies every reader report explicitly identifies the opaque node or transition', async () => {
      const sqlWhere = Sql.toWhere(opaqueEligibilityBroad, {
        dialect: 'postgres',
        rowPrefix: Path.root(),
        column: snakeColumn,
      })
      expect(Result.isFailure(sqlWhere)).toBe(true)
      if (Result.isFailure(sqlWhere)) {
        expect(sqlWhere.failure.message).toContain('externalEligibilityCheck')
      }

      const sqlValue = Sql.toValue(opaqueDiscountCapNarrow, {
        dialect: 'sqlite',
        rowPrefix: Path.root(),
        column: snakeColumn,
      })
      expect(Result.isFailure(sqlValue)).toBe(true)
      if (Result.isFailure(sqlValue)) {
        expect(sqlValue.failure.message).toContain('externalDiscountCap')
      }

      const sqlUpdate = Sql.toUpdate(
        'carts',
        ApplyDiscountOpaque,
        { discountCents: 500, couponCode: 'SAVE5' },
        {
          dialect: 'postgres',
          column: snakeColumn,
          whereId: { field: s => s.id, value: 'cart-opaque-2' },
        },
      )
      expect(Result.isFailure(sqlUpdate)).toBe(true)
      if (Result.isFailure(sqlUpdate)) {
        expect(sqlUpdate.failure.message).toContain('ApplyDiscountOpaque')
      }

      expect(() => Compile.expr(opaqueDiscountCapNarrow)).toThrow(/externalDiscountCap/)
      expect(() => Compile.transition(ClientApplyDiscountOpaque)).toThrow(
        /ClientApplyDiscountOpaque/,
      )
      expect(() => Compile.machine(ClientMixedOpaqueCartMachine)).toThrow(/ApplyDiscount/)

      const absInv = Abstract.checkInvariant(Cart, opaqueEligibilityBroad)
      expect(Verdict.isUnknown(absInv)).toBe(true)
      if (Verdict.isUnknown(absInv)) {
        expect(absInv.reason).toMatch(/opaque|externalEligibilityCheck/i)
      }

      const absTrans = Abstract.checkTransition(Cart, ApplyDiscountOpaque)
      expect(Verdict.isUnknown(absTrans)).toBe(true)
      if (Verdict.isUnknown(absTrans)) {
        expect(absTrans.reason).toMatch(/opaque|ApplyDiscountOpaque|discountCents/i)
      }

      const proveInv = await Effect.runPromise(Prove.invariant(Cart, opaqueEligibilityBroad))
      expect(Verdict.isUnknown(proveInv)).toBe(true)
      if (Verdict.isUnknown(proveInv)) {
        expect(proveInv.reason).toMatch(/opaque|externalEligibilityCheck/i)
      }

      const proveImpl = await Effect.runPromise(
        Prove.implements(ApplyDiscountContract, ApplyDiscountOpaque),
      )
      expect(Verdict.isUnknown(proveImpl)).toBe(true)
      if (Verdict.isUnknown(proveImpl)) {
        expect(proveImpl.reason.length).toBeGreaterThan(0)
      }

      const pairComm = Pairs.commutes(AddItem, ApplyDiscountOpaque)
      expect(Verdict.isUnknown(pairComm)).toBe(true)
      if (Verdict.isUnknown(pairComm)) {
        expect(pairComm.reason.length).toBeGreaterThan(0)
      }

      const opqManifest = await Effect.runPromise(Tooling.manifest(MixedOpaqueDefinitions))
      const unhashableNames = opqManifest.unhashable.map(u => u.name)
      expect(unhashableNames.some(name => name.includes('applyDiscountOpaque'))).toBe(true)
      expect(unhashableNames.some(name => name.includes('adjustLoyaltyOpaque'))).toBe(true)
      expect(unhashableNames.some(name => name.includes('opaqueDiscountCapNarrow'))).toBe(true)
      expect(unhashableNames.some(name => name.includes('opaqueEligibilityBroad'))).toBe(true)
      for (const entry of opqManifest.unhashable) {
        expect(entry.reason).toMatch(/opaque/i)
      }
    })
  })
})
