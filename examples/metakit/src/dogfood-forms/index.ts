import { Option, Result, Schema, pipe } from 'effect'
import { Expr, Num, Path } from '@doeixd/metakit'
import * as Bool from '@doeixd/metakit/bool'
import { Money, Text } from '@doeixd/metakit/domain'
import * as Eq from '@doeixd/metakit/eq'
import * as Fn from '@doeixd/metakit/fn'
import * as For from '@doeixd/metakit/for'
import * as Inspect from '@doeixd/metakit/inspect'
import * as Kit from '@doeixd/metakit/kit'
import * as Opt from '@doeixd/metakit/opt'
import * as Ord from '@doeixd/metakit/ord'
import * as Rec from '@doeixd/metakit/rec'
import * as Sets from '@doeixd/metakit/sets'
import * as Str from '@doeixd/metakit/str'
import * as Tooling from '@doeixd/metakit/tooling'

// ---------------------------------------------------------------------------
// 1. Domain Schemas & Annotated Form Shapes
// ---------------------------------------------------------------------------

export const Usd = Money.make('USD')

export const BoundedAge = Schema.Int.check(
  Schema.isBetween({ minimum: 13, maximum: 120 }),
).annotate({
  title: 'Age',
  description: 'Applicant age in years (must be between 13 and 120)',
})

export const BoundedCents = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10_000_000 }))

export const BoundedShippingCents = Schema.Int.check(
  Schema.isBetween({ minimum: 0, maximum: 100_000 }),
)

export const Address = Schema.Struct({
  line1: Text.schema.annotate({
    title: 'Street Address',
    description: 'Primary street line',
  }),
  city: Text.schema.annotate({
    title: 'City',
    description: 'City or locality',
  }),
  postalCode: Text.schema.annotate({
    title: 'Postal Code',
    description: 'ZIP or postal code',
  }),
  country: Text.schema.annotate({
    title: 'Country',
    description: 'Two-letter ISO country code',
  }),
}).annotate({
  title: 'Address',
  description: 'Mailing or billing address',
})

export type Address = typeof Address.Type

export const CountrySet = Sets.of(Text.schema)

export const SignUpFormBase = Schema.Struct({
  email: Text.schema.annotate({
    title: 'Email',
    description: 'Account email address containing @ and a domain dot',
  }),
  password: Text.schema.annotate({
    title: 'Password',
    description: 'At least 8 characters after trimming whitespace',
  }),
  confirmPassword: Text.schema.annotate({
    title: 'Confirm Password',
    description: 'Must exactly match password',
  }),
  age: BoundedAge,
  acceptedTerms: Schema.Boolean.annotate({
    title: 'Terms of Service',
    description: 'Applicant must accept the terms of service',
  }),
}).annotate({
  title: 'Sign-Up Form',
  description: 'New account registration payload',
})

export type SignUpFormBase = typeof SignUpFormBase.Type

export const SignUpForm = SignUpFormBase.pipe(
  Expr.refine(
    $ =>
      Expr.all(
        Str.contains(Str.trim($.email), '@'),
        Str.contains(Str.trim($.email), '.'),
        Ord.gte(Str.len(Str.trim($.password)), 8),
        Eq.is($.password, $.confirmPassword),
        Eq.is($.acceptedTerms, true),
      ),
    {
      message:
        'Sign-up requires a valid email, a password of at least 8 characters matching confirmation, and accepted terms',
    },
  ),
)

export type SignUpForm = typeof SignUpForm.Type

export const CheckoutRowBase = Schema.Struct({
  id: Text.schema,
  country: Text.schema.annotate({
    title: 'Shipping Country',
    description: 'ISO country code for delivery',
  }),
  sameAsShipping: Schema.Boolean.annotate({
    title: 'Billing Same As Shipping',
    description: 'Reuse shipping address for billing',
  }),
  billingPostalCode: Schema.NullOr(Text.schema).annotate({
    title: 'Billing Postal Code',
    description: 'Required when billing address differs from shipping',
  }),
  promoCode: Schema.NullOr(Text.schema).annotate({
    title: 'Promo Code',
    description: 'Optional promotional code starting with SAVE or VIP (6-12 chars)',
  }),
  subtotalCents: BoundedCents.annotate({
    title: 'Subtotal (cents)',
    description: 'Order subtotal before discount and shipping',
  }),
  discountCents: BoundedCents.annotate({
    title: 'Discount (cents)',
    description: 'Applied discount, never exceeding subtotal',
  }),
  shippingCents: BoundedShippingCents.annotate({
    title: 'Shipping (cents)',
    description: 'Shipping fee in cents',
  }),
}).annotate({
  title: 'Checkout Form Row',
  description: 'Flat checkout submission persisted in SQL and validated in memory',
})

export type CheckoutRowBase = typeof CheckoutRowBase.Type

export const CheckoutRow = CheckoutRowBase.pipe(
  Expr.refine(
    $ =>
      Expr.all(
        Ord.lte($.discountCents, $.subtotalCents),
        Bool.or(
          Eq.is($.sameAsShipping, true),
          Bool.and(
            Opt.isSome($.billingPostalCode),
            Ord.gt(Str.len(Str.trim(Opt.getOrElse($.billingPostalCode, ''))), 0),
          ),
        ),
      ),
    {
      message:
        'Discount cannot exceed subtotal, and a non-empty billing postal code is required unless billing matches shipping',
    },
  ),
)

export type CheckoutRow = typeof CheckoutRow.Type

// ---------------------------------------------------------------------------
// 2. Contract-First Fn Validators & Transforms
// ---------------------------------------------------------------------------

// 2a. Sign-up cross-field validator (password confirmation, email format, age, terms)
export const validateSignUpSpec = Fn.params({
  email: Text.schema,
  password: Text.schema,
  confirmPassword: Text.schema,
  age: BoundedAge,
  acceptedTerms: Schema.Boolean,
})
  .returns(Schema.Boolean)
  .ensures(({ params, result }) =>
    Expr.implies(
      Eq.is(result, true),
      Expr.all(
        Eq.is(params.password, params.confirmPassword),
        Eq.is(params.acceptedTerms, true),
        Ord.gte(params.age, 13),
      ),
    ),
  )

export const validateSignUp = validateSignUpSpec.body(p =>
  Expr.all(
    Str.contains(Str.trim(p.email), '@'),
    Str.contains(Str.trim(p.email), '.'),
    Ord.gte(Str.len(Str.trim(p.password)), 8),
    Eq.is(p.password, p.confirmPassword),
    Ord.between(p.age, 13, 120),
    Eq.is(p.acceptedTerms, true),
  ),
)

// Tightened revision of validateSignUp (12-char password) for semanticDiff probing
export const validateSignUpStrict = validateSignUpSpec.body(p =>
  Expr.all(
    Str.contains(Str.trim(p.email), '@'),
    Str.contains(Str.trim(p.email), '.'),
    Ord.gte(Str.len(Str.trim(p.password)), 12),
    Eq.is(p.password, p.confirmPassword),
    Ord.between(p.age, 13, 120),
    Eq.is(p.acceptedTerms, true),
  ),
)

// 2b. Optional promo code validator using Opt + Str
export const validatePromoCode = Fn.params({
  promoCode: Schema.NullOr(Text.schema),
})
  .returns(Schema.Boolean)
  .ensures(({ params, result }) => Expr.implies(Opt.isNone(params.promoCode), Eq.is(result, true)))
  .body(p =>
    Opt.match(p.promoCode, {
      onNone: () => Expr.lit(true),
      onSome: code => {
        const normalized = Str.upperAscii(Str.trim(code))
        return Expr.all(
          Bool.or(Str.startsWith(normalized, 'SAVE'), Str.startsWith(normalized, 'VIP')),
          Ord.between(Str.len(normalized), 6, 12),
        )
      },
    }),
  )

// 2c. Billing vs. shipping address resolution using Rec + Opt
export const normalizeAddress = Fn.params({
  address: Address,
})
  .returns(Address)
  .body(p =>
    pipe(
      p.address,
      Rec.with({
        postalCode: Str.upperAscii(Str.trim(p.address.postalCode)),
        country: Str.upperAscii(Str.trim(p.address.country)),
      }),
    ),
  )

export const resolveBillingAddress = Fn.params({
  sameAsShipping: Schema.Boolean,
  shipping: Address,
  billing: Schema.NullOr(Address),
})
  .where(p => Bool.or(Eq.is(p.sameAsShipping, true), Opt.isSome(p.billing)))
  .returns(Address)
  .body(p =>
    Expr.when(p.sameAsShipping, {
      then: normalizeAddress.bare({ address: p.shipping }),
      else: Opt.match(p.billing, {
        onNone: () => normalizeAddress.bare({ address: p.shipping }),
        onSome: b =>
          pipe(
            b,
            Rec.with({
              postalCode: Str.upperAscii(Str.trim(Rec.get(b, r => r.postalCode))),
              country: Str.upperAscii(Str.trim(Rec.get(b, r => r.country))),
            }),
          ),
      }),
    }),
  )

// Struct transform with Rec.pick, Rec.omit, Rec.merge, and Rec.make
export const ShippingSummary = Schema.Struct({
  city: Text.schema,
  country: Text.schema,
  postalCode: Text.schema,
})

export const toShippingSummary = Fn.params({
  address: Address,
  overrideCountry: Schema.NullOr(Text.schema),
})
  .returns(ShippingSummary)
  .body(p => {
    const withoutLine1 = pipe(
      p.address,
      Rec.omit(a => [a.line1]),
    )
    const picked = pipe(
      withoutLine1,
      Rec.pick(a => [a.city, a.country, a.postalCode]),
    )
    const override = Rec.make(Schema.Struct({ country: Text.schema }), {
      country: Opt.getOrElse(p.overrideCountry, p.address.country),
    })
    return Rec.merge(picked, override)
  })

// 2d. Allowed country set check using Sets
export const checkShippingCountry = Fn.params({
  country: Text.schema,
  allowed: CountrySet,
  blocked: CountrySet,
})
  .where(p => Sets.nonEmpty(p.allowed))
  .returns(Schema.Boolean)
  .ensures(({ params, result }) =>
    Expr.implies(Eq.is(result, true), Bool.not(Sets.has(params.blocked, params.country))),
  )
  .body(p => {
    const deliverable = Sets.difference(p.allowed, p.blocked)
    return Sets.has(deliverable, p.country)
  })

// 2e. Fixed-shape compile-time field expansion using For.fields
export const allAddressFieldsFilled = Fn.params({
  address: Address,
})
  .returns(Schema.Boolean)
  .body(p => For.every(For.fields(p.address), ({ each }) => Ord.gt(Str.len(Str.trim(each)), 0)))

export const countFilledAddressFields = Fn.params({
  address: Address,
})
  .returns(Schema.Int)
  .ensures(({ result }) => Ord.between(result, 0, 4))
  .body(p => For.count(For.fields(p.address), ({ each }) => Ord.gt(Str.len(Str.trim(each)), 0)))

// 2f. Checkout total with strong arithmetic postcondition for Prove.fn
export const CheckoutTotal = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10_100_000 }))

export const checkoutTotalCents = Fn.params({
  subtotalCents: BoundedCents,
  discountCents: BoundedCents,
  shippingCents: BoundedShippingCents,
})
  .where(p => Ord.lte(p.discountCents, p.subtotalCents))
  .returns(CheckoutTotal)
  .ensures(({ params, result }) =>
    Expr.all(
      Ord.gte(result, params.shippingCents),
      Ord.lte(result, Num.add(params.subtotalCents, params.shippingCents)),
    ),
  )
  .body(p => Num.add(Num.sub(p.subtotalCents, p.discountCents), p.shippingCents))

// ---------------------------------------------------------------------------
// 3. Standalone Expressions over Form Rows (for SQL, Compile, Conformance, Abstract)
// ---------------------------------------------------------------------------

const $signUp = Path.from(SignUpFormBase)
const $checkout = Path.from(CheckoutRowBase)

export const signUpValidExpr = validateSignUp.bare({
  email: $signUp.email,
  password: $signUp.password,
  confirmPassword: $signUp.confirmPassword,
  age: $signUp.age,
  acceptedTerms: $signUp.acceptedTerms,
})

export const checkoutPromoValidExpr = validatePromoCode.bare({
  promoCode: $checkout.promoCode,
})

export const checkoutTotalExpr = checkoutTotalCents.bare({
  subtotalCents: $checkout.subtotalCents,
  discountCents: $checkout.discountCents,
  shippingCents: $checkout.shippingCents,
})

export const checkoutRowEligibleExpr = Expr.all(
  Eq.oneOf($checkout.country, ['US', 'CA', 'GB', 'DE', 'FR', 'JP']),
  Ord.lte($checkout.discountCents, $checkout.subtotalCents),
  Bool.or(
    Eq.is($checkout.sameAsShipping, true),
    Bool.and(
      Opt.isSome($checkout.billingPostalCode),
      Ord.gt(Str.len(Str.trim(Opt.getOrElse($checkout.billingPostalCode, ''))), 0),
    ),
  ),
  checkoutPromoValidExpr,
)

// ---------------------------------------------------------------------------
// 4. Human-Readable Refusal Formatting using @doeixd/metakit/inspect + Expr.explain
// ---------------------------------------------------------------------------

export interface HumanRefusalReport {
  readonly ok: boolean
  readonly headline: string
  readonly fieldErrors: ReadonlyArray<{
    readonly field: string
    readonly label: string
    readonly reason: string
  }>
  readonly failingClauses: ReadonlyArray<string>
}

export const explainSignUpForHuman = (submission: SignUpFormBase): HumanRefusalReport => {
  const specs = Inspect.fieldSpecs(SignUpForm)
  const labelByField = new Map<string, string>()
  for (const spec of specs) {
    labelByField.set(
      spec.name,
      Option.getOrElse(spec.title, () => spec.name),
    )
  }

  const explanation = Expr.explain(signUpValidExpr, submission)
  const valid = Expr.holds(signUpValidExpr, submission)
  if (valid) {
    return {
      ok: true,
      headline: 'Sign-up form is valid.',
      fieldErrors: [],
      failingClauses: [],
    }
  }

  const failingClauses: Array<string> = []
  const fieldErrors: Array<{ field: string; label: string; reason: string }> = []
  for (const part of explanation.parts) {
    const val = Option.getOrUndefined(part.value)
    if (val === false || val === null) {
      const clause = Expr.show(part.term)
      failingClauses.push(clause)
      for (const reading of part.reads) {
        const field = Path.format(
          reading.place.filter((seg): seg is string => typeof seg === 'string'),
        )
        const label = labelByField.get(field) ?? field
        fieldErrors.push({
          field,
          label,
          reason: `${label} failed check: ${clause}`,
        })
      }
    }
  }

  const schemaRule = Expr.rulesOf(SignUpForm).find(r => r.at.length === 0)
  const headline =
    schemaRule !== undefined
      ? Option.getOrElse(schemaRule.message, () => 'Sign-up form validation failed.')
      : 'Sign-up form validation failed.'

  return {
    ok: false,
    headline,
    fieldErrors,
    failingClauses,
  }
}

export const formatFnRefusalForHuman = <R>(
  fnName: string,
  result: Result.Result<R, Fn.FnContractError>,
): string =>
  Result.match(result, {
    onSuccess: () => `${fnName}: accepted`,
    onFailure: err => `${fnName} refused at ${err.phase}: ${err.detail}`,
  })

// ---------------------------------------------------------------------------
// 5. Authored Accepted / Refused Examples (row 264 A)
// ---------------------------------------------------------------------------

export const signUpExamples: ReadonlyArray<{
  readonly name: string
  readonly input: SignUpFormBase
  readonly expectedValid: boolean
}> = [
  {
    name: 'valid adult sign-up',
    input: {
      email: 'alice@example.com',
      password: 'correct-horse-battery',
      confirmPassword: 'correct-horse-battery',
      age: 29,
      acceptedTerms: true,
    },
    expectedValid: true,
  },
  {
    name: 'valid trimmed email and exact 8-char password',
    input: {
      email: '  bob@shop.co  ',
      password: '12345678',
      confirmPassword: '12345678',
      age: 13,
      acceptedTerms: true,
    },
    expectedValid: true,
  },
  {
    name: 'refused: mismatched password confirmation',
    input: {
      email: 'alice@example.com',
      password: 'correct-horse-battery',
      confirmPassword: 'wrong-confirmation',
      age: 29,
      acceptedTerms: true,
    },
    expectedValid: false,
  },
  {
    name: 'refused: password too short after trim',
    input: {
      email: 'alice@example.com',
      password: '  short  ',
      confirmPassword: '  short  ',
      age: 29,
      acceptedTerms: true,
    },
    expectedValid: false,
  },
  {
    name: 'refused: email missing @',
    input: {
      email: 'alice.example.com',
      password: 'correct-horse-battery',
      confirmPassword: 'correct-horse-battery',
      age: 29,
      acceptedTerms: true,
    },
    expectedValid: false,
  },
  {
    name: 'refused: terms not accepted',
    input: {
      email: 'alice@example.com',
      password: 'correct-horse-battery',
      confirmPassword: 'correct-horse-battery',
      age: 29,
      acceptedTerms: false,
    },
    expectedValid: false,
  },
]

export const checkoutRowExamples: ReadonlyArray<{
  readonly name: string
  readonly row: CheckoutRowBase
  readonly expectedEligible: boolean
}> = [
  {
    name: 'accepted: US shipping, same billing, valid SAVE promo',
    row: {
      id: 'chk-1',
      country: 'US',
      sameAsShipping: true,
      billingPostalCode: null,
      promoCode: ' save20 ',
      subtotalCents: 10_000,
      discountCents: 2_000,
      shippingCents: 500,
    },
    expectedEligible: true,
  },
  {
    name: 'accepted: DE shipping, separate billing postal, no promo',
    row: {
      id: 'chk-2',
      country: 'DE',
      sameAsShipping: false,
      billingPostalCode: '10115',
      promoCode: null,
      subtotalCents: 5_000,
      discountCents: 0,
      shippingCents: 900,
    },
    expectedEligible: true,
  },
  {
    name: 'refused: separate billing missing postal code',
    row: {
      id: 'chk-3',
      country: 'US',
      sameAsShipping: false,
      billingPostalCode: null,
      promoCode: 'VIP100',
      subtotalCents: 8_000,
      discountCents: 1_000,
      shippingCents: 500,
    },
    expectedEligible: false,
  },
  {
    name: 'refused: invalid promo code format',
    row: {
      id: 'chk-4',
      country: 'CA',
      sameAsShipping: true,
      billingPostalCode: null,
      promoCode: 'BAD',
      subtotalCents: 8_000,
      discountCents: 500,
      shippingCents: 500,
    },
    expectedEligible: false,
  },
  {
    name: 'refused: disallowed country',
    row: {
      id: 'chk-5',
      country: 'XX',
      sameAsShipping: true,
      billingPostalCode: null,
      promoCode: null,
      subtotalCents: 4_000,
      discountCents: 0,
      shippingCents: 500,
    },
    expectedEligible: false,
  },
  {
    name: 'refused: discount exceeds subtotal',
    row: {
      id: 'chk-6',
      country: 'GB',
      sameAsShipping: true,
      billingPostalCode: null,
      promoCode: 'VIP2026',
      subtotalCents: 2_000,
      discountCents: 3_000,
      shippingCents: 500,
    },
    expectedEligible: false,
  },
]

// ---------------------------------------------------------------------------
// 6. Tooling Index & Manifest Definitions (v1 and v2 for semanticDiff)
// ---------------------------------------------------------------------------

export const FormRefs = Kit.refs('forms.checkout', {
  validateSignUp,
  validatePromoCode,
  resolveBillingAddress,
  toShippingSummary,
  checkShippingCountry,
  allAddressFieldsFilled,
  countFilledAddressFields,
  checkoutTotalCents,
  signUpValidExpr,
  checkoutRowEligibleExpr,
})

export const FormRefsV2 = Kit.refs('forms.checkout', {
  validateSignUp: validateSignUpStrict,
  validatePromoCode,
  resolveBillingAddress,
  toShippingSummary,
  checkShippingCountry,
  allAddressFieldsFilled,
  countFilledAddressFields,
  checkoutTotalCents,
  signUpValidExpr,
  checkoutRowEligibleExpr,
})

export const FormDefinitions: ReadonlyArray<Tooling.DefinitionEntry> = [
  Tooling.Definition.fn(FormRefs.validateSignUp),
  Tooling.Definition.fn(FormRefs.validatePromoCode),
  Tooling.Definition.fn(FormRefs.resolveBillingAddress),
  Tooling.Definition.fn(FormRefs.toShippingSummary),
  Tooling.Definition.fn(FormRefs.checkShippingCountry),
  Tooling.Definition.fn(FormRefs.allAddressFieldsFilled),
  Tooling.Definition.fn(FormRefs.countFilledAddressFields),
  Tooling.Definition.fn(FormRefs.checkoutTotalCents),
  Tooling.Definition.expr(FormRefs.signUpValidExpr),
  Tooling.Definition.expr(FormRefs.checkoutRowEligibleExpr),
]

export const FormDefinitionsV2: ReadonlyArray<Tooling.DefinitionEntry> = [
  Tooling.Definition.fn(FormRefsV2.validateSignUp),
  Tooling.Definition.fn(FormRefsV2.validatePromoCode),
  Tooling.Definition.fn(FormRefsV2.resolveBillingAddress),
  Tooling.Definition.fn(FormRefsV2.toShippingSummary),
  Tooling.Definition.fn(FormRefsV2.checkShippingCountry),
  Tooling.Definition.fn(FormRefsV2.allAddressFieldsFilled),
  Tooling.Definition.fn(FormRefsV2.countFilledAddressFields),
  Tooling.Definition.fn(FormRefsV2.checkoutTotalCents),
  Tooling.Definition.expr(FormRefsV2.signUpValidExpr),
  Tooling.Definition.expr(FormRefsV2.checkoutRowEligibleExpr),
]
