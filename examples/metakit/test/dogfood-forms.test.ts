import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Num, Path } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Compile from '@doeixd/metakit/compile'
import * as Conformance from '@doeixd/metakit/conformance'
import * as Eq from '@doeixd/metakit/eq'
import * as Fn from '@doeixd/metakit/fn'
import * as Inspect from '@doeixd/metakit/inspect'
import * as Lowered from '@doeixd/metakit/lowered'
import * as Ord from '@doeixd/metakit/ord'
import * as Prove from '@doeixd/metakit/prove'
import * as Sql from '@doeixd/metakit/sql'
import * as Tooling from '@doeixd/metakit/tooling'
import * as ToolingVerify from '@doeixd/metakit/tooling/verify'
import * as Verdict from '@doeixd/metakit/verdict'
import {
  CheckoutRow,
  CheckoutRowBase,
  FormDefinitions,
  FormDefinitionsV2,
  FormRefs,
  SignUpForm,
  SignUpFormBase,
  allAddressFieldsFilled,
  checkShippingCountry,
  checkoutRowEligibleExpr,
  checkoutRowExamples,
  checkoutTotalCents,
  checkoutTotalExpr,
  countFilledAddressFields,
  explainSignUpForHuman,
  formatFnRefusalForHuman,
  resolveBillingAddress,
  signUpExamples,
  signUpValidExpr,
  toShippingSummary,
  validatePromoCode,
  validateSignUp,
  validateSignUpSpec,
} from '../src/dogfood-forms/index.js'

const snakeColumn = (segments: ReadonlyArray<string>) =>
  segments
    .join('_')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()

const sampleShipping = {
  line1: '123 Market St',
  city: 'San Francisco',
  postalCode: ' 94105 ',
  country: ' us ',
}

const sampleBilling = {
  line1: '500 Billing Way',
  city: 'Austin',
  postalCode: ' 78701 ',
  country: ' us ',
}

describe('W11 Cold Build 2 — Sign-Up & Checkout Forms', () => {
  describe('1. Cross-field Fn contracts, Rec, Sets, Opt, Str, and For', () => {
    it('evaluates authored sign-up examples and rejects unimplemented FnSpec at compile time', () => {
      const _verifyUnimplementedRejected = () => {
        // @ts-expect-error — body-less FnSpec cannot be passed to Fn.run
        return Fn.run(validateSignUpSpec, signUpExamples[0]!.input)
      }
      void _verifyUnimplementedRejected

      for (const ex of signUpExamples) {
        const res = Fn.run(validateSignUp, ex.input)
        expect(res, ex.name).toBe(ex.expectedValid)
        expect(Schema.is(SignUpForm)(ex.input), ex.name).toBe(ex.expectedValid)
      }

      // Symbolic guarded call on a Fn with Text.schema throws Fn.UnstatedGuard naming metakit/text/noNul
      const $su = Path.from(SignUpFormBase)
      expect(() =>
        validateSignUp({
          email: $su.email,
          password: $su.password,
          confirmPassword: $su.confirmPassword,
          age: $su.age,
          acceptedTerms: $su.acceptedTerms,
        }),
      ).toThrow(Fn.UnstatedGuard)

      // Schema parameter boundary failure (age < 13) returns FnContractError at phase 'params'
      const underage = Fn.runChecked(validateSignUp, {
        ...signUpExamples[0]!.input,
        age: 10,
      })
      expect(Result.isFailure(underage)).toBe(true)
      expect(formatFnRefusalForHuman('validateSignUp', underage)).toContain('refused at params')
    })

    it('validates optional promo codes (Opt + Str) and resolves billing/shipping addresses (Rec + Opt)', () => {
      expect(Fn.run(validatePromoCode, { promoCode: null })).toBe(true)
      expect(Fn.run(validatePromoCode, { promoCode: ' save20 ' })).toBe(true)
      expect(Fn.run(validatePromoCode, { promoCode: 'vip2026' })).toBe(true)
      expect(Fn.run(validatePromoCode, { promoCode: 'BAD' })).toBe(false)
      expect(Fn.run(validatePromoCode, { promoCode: 'SAVE1234567890' })).toBe(false)

      // Billing same as shipping -> normalizes shipping postalCode & country
      const sameBilling = Fn.run(resolveBillingAddress, {
        sameAsShipping: true,
        shipping: sampleShipping,
        billing: null,
      })
      expect(sameBilling).toEqual({
        line1: '123 Market St',
        city: 'San Francisco',
        postalCode: '94105',
        country: 'US',
      })

      // Distinct billing address -> normalizes billing address
      const diffBilling = Fn.run(resolveBillingAddress, {
        sameAsShipping: false,
        shipping: sampleShipping,
        billing: sampleBilling,
      })
      expect(diffBilling).toEqual({
        line1: '500 Billing Way',
        city: 'Austin',
        postalCode: '78701',
        country: 'US',
      })

      // Violating `where` precondition (sameAsShipping=false, billing=null) refuses at 'where'
      const missingBilling = Fn.runChecked(resolveBillingAddress, {
        sameAsShipping: false,
        shipping: sampleShipping,
        billing: null,
      })
      expect(Result.isFailure(missingBilling)).toBe(true)
      if (Result.isFailure(missingBilling)) {
        expect(missingBilling.failure.phase).toBe('where')
      }
      expect(formatFnRefusalForHuman('resolveBillingAddress', missingBilling)).toContain(
        'refused at where',
      )

      // Struct transform with Rec.omit, Rec.pick, Rec.merge, Rec.make
      const summary = Fn.run(toShippingSummary, {
        address: sampleShipping,
        overrideCountry: 'CA',
      })
      expect(summary).toEqual({
        city: 'San Francisco',
        country: 'CA',
        postalCode: ' 94105 ',
      })
    })

    it('checks allowed country sets (Sets) and compile-time field expansion (For.fields)', () => {
      const allowed = new Set(['CA', 'DE', 'GB', 'US'])
      const blocked = new Set(['DE'])

      expect(Fn.run(checkShippingCountry, { country: 'US', allowed, blocked })).toBe(true)
      expect(Fn.run(checkShippingCountry, { country: 'DE', allowed, blocked })).toBe(false)
      expect(Fn.run(checkShippingCountry, { country: 'FR', allowed, blocked })).toBe(false)

      // Empty allowed set violates `where: Sets.nonEmpty(p.allowed)`
      const emptyAllowed = Fn.runChecked(checkShippingCountry, {
        country: 'US',
        allowed: new Set(),
        blocked: new Set(),
      })
      expect(Result.isFailure(emptyAllowed)).toBe(true)
      if (Result.isFailure(emptyAllowed)) {
        expect(emptyAllowed.failure.phase).toBe('where')
      }

      // For.fields compile-time expansion across all 4 fields of Address
      expect(Fn.run(allAddressFieldsFilled, { address: sampleShipping })).toBe(true)
      expect(Fn.run(countFilledAddressFields, { address: sampleShipping })).toBe(4)

      const partialAddr = { ...sampleShipping, city: '   ', postalCode: '' }
      expect(Fn.run(allAddressFieldsFilled, { address: partialAddr })).toBe(false)
      expect(Fn.run(countFilledAddressFields, { address: partialAddr })).toBe(2)

      // Fn composition: partial + map
      const standardShippingTotal = Fn.partial(checkoutTotalCents, { shippingCents: 500 })
      const totalWithTax = Fn.map(standardShippingTotal, total => Num.add(total, 100))
      expect(Fn.run(totalWithTax, { subtotalCents: 4_000, discountCents: 500 })).toBe(4_100)
    })
  })

  describe('2. Human-Readable Refusals & Inspect Metadata', () => {
    it('extracts fieldSpecs, JSON Schema, and FnSpecInfo for both specs and implemented Fns', () => {
      const specs = Inspect.fieldSpecs(SignUpForm)
      const ageSpec = specs.find(s => s.name === 'age')
      expect(ageSpec).toBeDefined()
      expect(Option.getOrUndefined(ageSpec!.title)).toBe('Age')
      expect(Option.getOrUndefined(ageSpec!.min)).toBe(13)
      expect(Option.getOrUndefined(ageSpec!.max)).toBe(120)

      const jsonSchema = Inspect.toJsonSchema(SignUpForm)
      expect(jsonSchema.title).toBe('Sign-Up Form')

      // Inspect works contract-first on a body-less FnSpec as well as implemented Fn
      const specInfo = Inspect.fn(validateSignUpSpec)
      expect(specInfo.params.map(p => p.name)).toEqual([
        'email',
        'password',
        'confirmPassword',
        'age',
        'acceptedTerms',
      ])
      expect(specInfo.hasEnsures).toBe(true)
      expect(specInfo.ensuresCount).toBe(1)

      const totalInfo = Inspect.fn(checkoutTotalCents)
      expect(totalInfo.whereCount).toBe(1)
      expect(totalInfo.hasEnsures).toBe(true)
      expect(Option.isSome(totalInfo.returnsJsonSchema)).toBe(true)
    })

    it('formats human-readable refusal explanations naming field titles and failing clauses', () => {
      const okReport = explainSignUpForHuman(signUpExamples[0]!.input)
      expect(okReport.ok).toBe(true)
      expect(okReport.fieldErrors).toHaveLength(0)

      // Mismatched password confirmation
      const mismatchReport = explainSignUpForHuman(signUpExamples[2]!.input)
      expect(mismatchReport.ok).toBe(false)
      expect(mismatchReport.headline).toContain('matching confirmation')
      expect(mismatchReport.fieldErrors.some(e => e.label === 'Password')).toBe(true)
      expect(mismatchReport.fieldErrors.some(e => e.label === 'Confirm Password')).toBe(true)
      expect(mismatchReport.failingClauses.length).toBeGreaterThanOrEqual(1)

      // Missing @ in email
      const emailReport = explainSignUpForHuman(signUpExamples[4]!.input)
      expect(emailReport.ok).toBe(false)
      expect(emailReport.fieldErrors.some(e => e.label === 'Email')).toBe(true)

      // Terms not accepted
      const termsReport = explainSignUpForHuman(signUpExamples[5]!.input)
      expect(termsReport.ok).toBe(false)
      expect(termsReport.fieldErrors.some(e => e.label === 'Terms of Service')).toBe(true)
    })
  })

  describe('3. Conformance & Cross-Reader Parity (Reference, Compile/Lowered, PGlite, node:sqlite)', () => {
    it('matches Expr.evalResult against Compile.expr and @doeixd/metakit/lowered helpers', () => {
      const compiledSignUp = Compile.expr(signUpValidExpr)
      const compiledCheckout = Compile.expr(checkoutRowEligibleExpr)
      const compiledTotal = Compile.expr(checkoutTotalExpr)

      for (const ex of signUpExamples) {
        const ref = Result.getOrThrow(Expr.evalResult(signUpValidExpr, ex.input))
        expect(compiledSignUp(ex.input)).toEqual({ ok: true, value: ref })
      }

      for (const ex of checkoutRowExamples) {
        const ref = Result.getOrThrow(Expr.evalResult(checkoutRowEligibleExpr, ex.row))
        expect(ref).toBe(ex.expectedEligible)
        expect(compiledCheckout(ex.row)).toEqual({ ok: true, value: ref })

        const refTotal = Result.getOrThrow(Expr.evalResult(checkoutTotalExpr, ex.row))
        expect(compiledTotal(ex.row)).toEqual({ ok: true, value: refTotal })
      }

      // Compile.source emits standalone ES module importing @doeixd/metakit/lowered
      const source = Compile.source(compiledSignUp)
      expect(source).toContain('@doeixd/metakit/lowered')

      // Direct probe of @doeixd/metakit/lowered string primitives used by form validators
      const trimmed = Lowered.trim(' save20 ')
      const upper = Lowered.upperAscii(trimmed)
      expect(upper).toBe('SAVE20')
      expect(Lowered.startsWith(upper, 'SAVE')).toBe(true)
      expect(Lowered.len(upper)).toBe(6)
      expect(Lowered.is(upper, 'SAVE20')).toBe(true)
    })

    it('matches Reference against SQL (toCheck, toWhere, toValue) on both PGlite and node:sqlite', async () => {
      const pgSignUpCheck = Result.getOrThrow(
        Sql.toCheck(SignUpForm, { dialect: 'postgres', column: snakeColumn }),
      )
      const sqSignUpCheck = Result.getOrThrow(Sql.toCheck(SignUpForm, { dialect: 'sqlite' }))

      const pgCheckoutCheck = Result.getOrThrow(
        Sql.toCheck(CheckoutRow, { dialect: 'postgres', column: snakeColumn }),
      )
      const sqCheckoutCheck = Result.getOrThrow(Sql.toCheck(CheckoutRow, { dialect: 'sqlite' }))

      // 1. PGlite setup
      const pglite = new PGlite()
      await pglite.exec(`
        CREATE TABLE sign_ups_unchecked (
          email TEXT NOT NULL,
          password TEXT NOT NULL,
          confirm_password TEXT NOT NULL,
          age INTEGER NOT NULL,
          accepted_terms BOOLEAN NOT NULL
        );
        CREATE TABLE sign_ups_checked (
          email TEXT NOT NULL,
          password TEXT NOT NULL,
          confirm_password TEXT NOT NULL,
          age INTEGER NOT NULL,
          accepted_terms BOOLEAN NOT NULL,
          ${pgSignUpCheck}
        );
        CREATE TABLE checkouts_unchecked (
          id TEXT PRIMARY KEY,
          country TEXT NOT NULL,
          same_as_shipping BOOLEAN NOT NULL,
          billing_postal_code TEXT,
          promo_code TEXT,
          subtotal_cents INTEGER NOT NULL,
          discount_cents INTEGER NOT NULL,
          shipping_cents INTEGER NOT NULL
        );
        CREATE TABLE checkouts_checked (
          id TEXT PRIMARY KEY,
          country TEXT NOT NULL,
          same_as_shipping BOOLEAN NOT NULL,
          billing_postal_code TEXT,
          promo_code TEXT,
          subtotal_cents INTEGER NOT NULL,
          discount_cents INTEGER NOT NULL,
          shipping_cents INTEGER NOT NULL,
          ${pgCheckoutCheck}
        );
      `)

      for (const ex of signUpExamples) {
        const row = ex.input
        await pglite.query(
          `INSERT INTO sign_ups_unchecked (email, password, confirm_password, age, accepted_terms)
           VALUES ($1, $2, $3, $4, $5)`,
          [row.email, row.password, row.confirmPassword, row.age, row.acceptedTerms],
        )
        const insertChecked = pglite.query(
          `INSERT INTO sign_ups_checked (email, password, confirm_password, age, accepted_terms)
           VALUES ($1, $2, $3, $4, $5)`,
          [row.email, row.password, row.confirmPassword, row.age, row.acceptedTerms],
        )
        if (ex.expectedValid) {
          await insertChecked
        } else {
          await expect(insertChecked).rejects.toThrow()
        }
      }

      for (const ex of checkoutRowExamples) {
        const r = ex.row
        await pglite.query(
          `INSERT INTO checkouts_unchecked (id, country, same_as_shipping, billing_postal_code, promo_code, subtotal_cents, discount_cents, shipping_cents)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            r.id,
            r.country,
            r.sameAsShipping,
            r.billingPostalCode,
            r.promoCode,
            r.subtotalCents,
            r.discountCents,
            r.shippingCents,
          ],
        )
        const insertChecked = pglite.query(
          `INSERT INTO checkouts_checked (id, country, same_as_shipping, billing_postal_code, promo_code, subtotal_cents, discount_cents, shipping_cents)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            r.id,
            r.country,
            r.sameAsShipping,
            r.billingPostalCode,
            r.promoCode,
            r.subtotalCents,
            r.discountCents,
            r.shippingCents,
          ],
        )
        if (Schema.is(CheckoutRow)(r)) {
          await insertChecked
        } else {
          await expect(insertChecked).rejects.toThrow()
        }
      }

      // 2. node:sqlite setup
      const sqlite = new DatabaseSync(':memory:')
      sqlite.exec(`
        CREATE TABLE sign_ups_unchecked (
          email TEXT NOT NULL,
          password TEXT NOT NULL,
          confirmPassword TEXT NOT NULL,
          age INTEGER NOT NULL,
          acceptedTerms INTEGER NOT NULL
        );
        CREATE TABLE sign_ups_checked (
          email TEXT NOT NULL,
          password TEXT NOT NULL,
          confirmPassword TEXT NOT NULL,
          age INTEGER NOT NULL,
          acceptedTerms INTEGER NOT NULL,
          ${sqSignUpCheck}
        );
        CREATE TABLE checkouts_unchecked (
          id TEXT PRIMARY KEY,
          country TEXT NOT NULL,
          sameAsShipping INTEGER NOT NULL,
          billingPostalCode TEXT,
          promoCode TEXT,
          subtotalCents INTEGER NOT NULL,
          discountCents INTEGER NOT NULL,
          shippingCents INTEGER NOT NULL
        );
        CREATE TABLE checkouts_checked (
          id TEXT PRIMARY KEY,
          country TEXT NOT NULL,
          sameAsShipping INTEGER NOT NULL,
          billingPostalCode TEXT,
          promoCode TEXT,
          subtotalCents INTEGER NOT NULL,
          discountCents INTEGER NOT NULL,
          shippingCents INTEGER NOT NULL,
          ${sqCheckoutCheck}
        );
      `)

      const sqInsSignUpUnchecked = sqlite.prepare(
        `INSERT INTO sign_ups_unchecked (email, password, confirmPassword, age, acceptedTerms) VALUES (?, ?, ?, ?, ?)`,
      )
      const sqInsSignUpChecked = sqlite.prepare(
        `INSERT INTO sign_ups_checked (email, password, confirmPassword, age, acceptedTerms) VALUES (?, ?, ?, ?, ?)`,
      )
      for (const ex of signUpExamples) {
        const r = ex.input
        sqInsSignUpUnchecked.run(
          r.email,
          r.password,
          r.confirmPassword,
          r.age,
          r.acceptedTerms ? 1 : 0,
        )
        if (ex.expectedValid) {
          sqInsSignUpChecked.run(
            r.email,
            r.password,
            r.confirmPassword,
            r.age,
            r.acceptedTerms ? 1 : 0,
          )
        } else {
          expect(() =>
            sqInsSignUpChecked.run(
              r.email,
              r.password,
              r.confirmPassword,
              r.age,
              r.acceptedTerms ? 1 : 0,
            ),
          ).toThrow()
        }
      }

      const sqInsChkUnchecked = sqlite.prepare(
        `INSERT INTO checkouts_unchecked (id, country, sameAsShipping, billingPostalCode, promoCode, subtotalCents, discountCents, shippingCents) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      const sqInsChkChecked = sqlite.prepare(
        `INSERT INTO checkouts_checked (id, country, sameAsShipping, billingPostalCode, promoCode, subtotalCents, discountCents, shippingCents) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      for (const ex of checkoutRowExamples) {
        const r = ex.row
        const rowArgs = [
          r.id,
          r.country,
          r.sameAsShipping ? 1 : 0,
          r.billingPostalCode,
          r.promoCode,
          r.subtotalCents,
          r.discountCents,
          r.shippingCents,
        ] as const
        sqInsChkUnchecked.run(...rowArgs)
        if (Schema.is(CheckoutRow)(r)) {
          sqInsChkChecked.run(...rowArgs)
        } else {
          expect(() => sqInsChkChecked.run(...rowArgs)).toThrow()
        }
      }

      // 3. Probe Sql.toWhere parity for signUpValidExpr on PGlite & node:sqlite
      const expectedValidEmails = signUpExamples
        .filter(e => e.expectedValid)
        .map(e => e.input.email)
        .sort()

      const pgSignUpWhere = Result.getOrThrow(
        Sql.toWhere(signUpValidExpr, {
          dialect: 'postgres',
          rowPrefix: Path.root(),
          column: snakeColumn,
        }),
      )
      const pgValidSignUps = await pglite.query<{ email: string }>(
        `SELECT email FROM sign_ups_unchecked WHERE ${pgSignUpWhere.text} ORDER BY email`,
        [...pgSignUpWhere.params],
      )
      expect(pgValidSignUps.rows.map(r => r.email)).toEqual(expectedValidEmails)

      const sqSignUpWhere = Result.getOrThrow(
        Sql.toWhere(signUpValidExpr, { dialect: 'sqlite', rowPrefix: Path.root() }),
      )
      const EmailRows = Schema.Array(Schema.Struct({ email: Schema.String }))
      const sqValidSignUps = Schema.decodeUnknownSync(EmailRows)(
        sqlite
          .prepare(
            `SELECT email FROM sign_ups_unchecked WHERE ${sqSignUpWhere.text} ORDER BY email`,
          )
          .all(...sqSignUpWhere.params),
      )
      expect(sqValidSignUps.map(r => r.email)).toEqual(expectedValidEmails)

      // 4. Probe Sql.toWhere parity for checkoutRowEligibleExpr on PGlite & node:sqlite
      const expectedEligibleIds = checkoutRowExamples
        .filter(e => e.expectedEligible)
        .map(e => e.row.id)
        .sort()

      const pgChkWhere = Result.getOrThrow(
        Sql.toWhere(checkoutRowEligibleExpr, {
          dialect: 'postgres',
          rowPrefix: Path.root(),
          column: snakeColumn,
        }),
      )
      const pgEligible = await pglite.query<{ id: string }>(
        `SELECT id FROM checkouts_unchecked WHERE ${pgChkWhere.text} ORDER BY id`,
        [...pgChkWhere.params],
      )
      expect(pgEligible.rows.map(r => r.id)).toEqual(expectedEligibleIds)

      const sqChkWhere = Result.getOrThrow(
        Sql.toWhere(checkoutRowEligibleExpr, { dialect: 'sqlite', rowPrefix: Path.root() }),
      )
      const IdRows = Schema.Array(Schema.Struct({ id: Schema.String }))
      const sqEligible = Schema.decodeUnknownSync(IdRows)(
        sqlite
          .prepare(`SELECT id FROM checkouts_unchecked WHERE ${sqChkWhere.text} ORDER BY id`)
          .all(...sqChkWhere.params),
      )
      expect(sqEligible.map(r => r.id)).toEqual(expectedEligibleIds)

      // 5. Probe Sql.toValue parity for checkoutTotalExpr on PGlite & node:sqlite
      const pgTotalVal = Result.getOrThrow(
        Sql.toValue(checkoutTotalExpr, {
          dialect: 'postgres',
          rowPrefix: Path.root(),
          column: snakeColumn,
        }),
      )
      const pgTotals = await pglite.query<{ id: string; total: number }>(
        `SELECT id, (${pgTotalVal.text}) AS total FROM checkouts_unchecked ORDER BY id`,
        [...pgTotalVal.params],
      )
      for (const row of pgTotals.rows) {
        const ex = checkoutRowExamples.find(e => e.row.id === row.id)!
        expect(Number(row.total)).toBe(
          Result.getOrThrow(Expr.evalResult(checkoutTotalExpr, ex.row)),
        )
      }

      const sqTotalVal = Result.getOrThrow(
        Sql.toValue(checkoutTotalExpr, { dialect: 'sqlite', rowPrefix: Path.root() }),
      )
      const TotalRows = Schema.Array(Schema.Struct({ id: Schema.String, total: Schema.Number }))
      const sqTotals = Schema.decodeUnknownSync(TotalRows)(
        sqlite
          .prepare(`SELECT id, (${sqTotalVal.text}) AS total FROM checkouts_unchecked ORDER BY id`)
          .all(...sqTotalVal.params),
      )
      for (const row of sqTotals) {
        const ex = checkoutRowExamples.find(e => e.row.id === row.id)!
        expect(row.total).toBe(Result.getOrThrow(Expr.evalResult(checkoutTotalExpr, ex.row)))
      }

      sqlite.close()
      await pglite.close()
    }, 60_000)

    it('verifies residualization soundness and sampled conformance parity', () => {
      const signUpReport = Conformance.checkResidualizeSoundness(
        signUpValidExpr,
        SignUpFormBase,
        env => ({ password: env.password, confirmPassword: env.confirmPassword }),
        { samples: 25, seed: 42 },
      )
      expect(signUpReport.ok).toBe(true)

      const checkoutReport = Conformance.checkResidualizeSoundness(
        checkoutRowEligibleExpr,
        CheckoutRowBase,
        env => ({ country: env.country, sameAsShipping: env.sameAsShipping }),
        { samples: 25, seed: 42 },
      )
      expect(checkoutReport.ok).toBe(true)

      // Sampled values from CheckoutRowBase: Reference vs Compile.expr must always agree
      const compiledCheckout = Compile.expr(checkoutRowEligibleExpr)
      const sampled = Conformance.valuesForSchema(CheckoutRowBase, { count: 20, seed: 7 })
      for (const val of sampled.values) {
        const refRes = Expr.evalResult(checkoutRowEligibleExpr, val)
        const compRes = compiledCheckout(val)
        if (Result.isSuccess(refRes)) {
          expect(compRes).toEqual({ ok: true, value: refRes.success })
        } else {
          expect(compRes.ok).toBe(false)
        }
      }

      // Partial form input: mismatched passwords immediately decide False even before email is typed
      const partialMismatch = Expr.judge(signUpValidExpr, {
        password: 'password123',
        confirmPassword: 'different123',
      })
      expect(Verdict.isFalse(partialMismatch)).toBe(true)

      // Partial form input: matching passwords without email stays Unknown
      const partialOpen = Expr.judge(signUpValidExpr, {
        password: 'password123',
        confirmPassword: 'password123',
      })
      expect(Verdict.isUnknown(partialOpen)).toBe(true)
    })
  })

  describe('4. Abstract, Prover (Prove.fn, Prove.invariant), and Tooling', () => {
    it('proves bounds via Abstract and verifies Fn contracts + invariants via Z3 Prove', async () => {
      // Abstract.fieldsOf and Abstract.facts over SignUpFormBase
      const fields = Abstract.fieldsOf([[['form'], SignUpFormBase]])
      const ageInfo = [...fields.entries()].find(([k]) => k.includes('age'))?.[1]
      expect(ageInfo?.kind).toBe('number')
      expect(ageInfo?.isInt).toBe(true)

      const signUpFacts = Abstract.facts(SignUpFormBase)
      const $su = Path.from(SignUpFormBase)
      expect(Verdict.isTrue(Expr.judge(Ord.gte($su.age, 13), {}, { facts: signUpFacts }))).toBe(
        true,
      )
      expect(Verdict.isTrue(Expr.judge(Ord.lt($su.age, 13), {}, { facts: signUpFacts }))).toBe(
        false,
      )
      expect(
        Verdict.isUnknown(
          Expr.judge(Eq.is($su.password, $su.confirmPassword), {}, { facts: signUpFacts }),
        ),
      ).toBe(true)

      // Abstract.checkInvariant on CheckoutRow
      const $chk = Path.from(CheckoutRow)
      const netNonNegative = Ord.gte(Num.sub($chk.subtotalCents, $chk.discountCents), 0)
      const absCheck = Abstract.checkInvariant(CheckoutRow, netNonNegative)
      expect(Verdict.isFalse(absCheck)).toBe(false)

      // Prove.invariant with Z3: CheckoutRow invariant implies subtotalCents - discountCents >= 0
      const invProof = await Effect.runPromise(Prove.invariant(CheckoutRow, netNonNegative))
      expect(Verdict.isTrue(invProof)).toBe(true)

      // Prove.fn with Z3 across arithmetic, string/bool, optional, set, and For.fields contracts
      const totalProof = await Effect.runPromise(Prove.fn(checkoutTotalCents))
      expect(Verdict.isTrue(totalProof)).toBe(true)

      const signUpProof = await Effect.runPromise(Prove.fn(validateSignUp))
      expect(Verdict.isTrue(signUpProof)).toBe(true)

      const promoProof = await Effect.runPromise(Prove.fn(validatePromoCode))
      expect(Verdict.isTrue(promoProof)).toBe(true)

      const countryProof = await Effect.runPromise(Prove.fn(checkShippingCountry))
      expect(Verdict.isTrue(countryProof)).toBe(true)

      const fieldsProof = await Effect.runPromise(Prove.fn(countFilledAddressFields))
      expect(Verdict.isTrue(fieldsProof)).toBe(true)
    })

    it('indexes Fn definitions, verifies obligations with ToolingVerify, and diffs contract revisions', async () => {
      const index = await Effect.runPromise(Tooling.makeIndex(FormDefinitions))

      // Tooling.context on indexed Fn definitions
      const signUpCtx = await Effect.runPromise(Tooling.context(index, FormRefs.validateSignUp))
      expect(signUpCtx.kind).toBe('fn')

      const totalCtx = await Effect.runPromise(Tooling.context(index, FormRefs.checkoutTotalCents))
      expect(totalCtx.kind).toBe('fn')

      // Tooling.obligations before verification
      const obls = await Effect.runPromise(Tooling.obligations(index))
      expect(obls.counts.Refuted).toBe(0)

      // ToolingVerify.verify runs Z3 Prove.fn over indexed functions:
      // 6 scalar/set/for Fns prove; 2 rec.make struct-returning Fns honestly report Unknown (0 Refuted)
      const verified = await Effect.runPromise(ToolingVerify.verify(index, { timeoutMs: 10_000 }))
      expect(verified.obligations.counts.Refuted).toBe(0)
      expect(verified.obligations.counts.Proven).toBe(6)
      expect(verified.obligations.counts.Unknown).toBe(2)

      // Verifying an individual scalar Fn by ID succeeds with ok: true
      const totalVerified = await Effect.runPromise(
        ToolingVerify.verifyById(index, FormRefs.checkoutTotalCents.address, { timeoutMs: 10_000 }),
      )
      expect(totalVerified.ok).toBe(true)
      expect(totalVerified.obligations.counts.Proven).toBe(1)

      // Manifest & semanticDiff detects tightening validateSignUp (8 chars -> 12 chars)
      const manifestV1 = await Effect.runPromise(Tooling.manifest(FormDefinitions))
      const manifestV2 = await Effect.runPromise(Tooling.manifest(FormDefinitionsV2))
      const diff = Tooling.semanticDiff(manifestV1, manifestV2)
      expect(diff.changed.length).toBeGreaterThanOrEqual(1)
    })
  })
})
