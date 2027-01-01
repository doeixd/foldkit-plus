# Write your own typed language

When you write business rules as plain TypeScript functions, you can only execute them in memory. Copying the same pricing or access rules into SQL queries, form checks, or audits creates copies that drift apart. Writing a small typed domain language fixes this: every rule is structured data that many tools can read—a JavaScript evaluator, a SQL compiler, a test runner—while TypeScript catches type mistakes at compile time.

MetaKit (`@doeixd/metakit`) provides an expression tree built over Effect `Schema` (Effect's runtime-and-type validator). Its authoring entry, `@doeixd/metakit/kit`, supplies the helpers to turn custom operations into a fluent language without boilerplate.

By the end of this guide, you will have a runnable billing language that evaluates in memory, tests its own mathematical properties, and translates boolean rules into parameterized SQL. You can inspect the finished code in [`examples/metakit/src/billing/index.ts`](../../examples/metakit/src/billing/index.ts) and [`examples/metakit/src/billing/sql.ts`](../../examples/metakit/src/billing/sql.ts).

## Define a primitive operation and check its laws

Start by describing your language's value types with Effect `Schema` (here `Schema.Int.check(Schema.isBetween(...))` constrains an integer to a range). Then declare a custom operation with `Operation.define` from `@doeixd/metakit/operation`: give it a unique dotted `id`, its argument and return Schemas (`args`, `returns`), and any mathematical properties (`claims`) it satisfies—such as `commutative`, `associative`, `identity`, `absorbing`, `monotone` (`'up'` means larger input gives larger output), and `total: true` (never throws on valid inputs).

Next, bind a JavaScript function to the operation with `Operation.implement` inside a named table (`Operation.implementations('billing-js', ...)`). Finally, run `Conformance.checkOperation` from `@doeixd/metakit/conformance`, which tests every claim across boundary and randomized inputs:

```ts
import { Schema } from 'effect'
import * as Conformance from '@doeixd/metakit/conformance'
import * as Operation from '@doeixd/metakit/operation'

const Bps = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10_000 }))

const stackDiscounts = Operation.define({
  id: 'billing.stackDiscounts',
  args: [Bps, Bps],
  returns: Bps,
  claims: {
    commutative: true,
    associative: true,
    identity: { value: 0, side: 'both' },
    absorbing: { value: 10_000, result: 10_000, side: 'both' },
    monotone: ['up', 'up'],
    total: true,
  },
})

const stackImpls = Operation.implementations(
  'billing-js',
  Operation.implement(stackDiscounts, (a, b) => Math.min(10_000, a + b)),
)

const stackReport = Conformance.checkOperation(stackDiscounts, stackImpls)
```

`stackReport.ok` is `true` and `stackReport.failures` is `[]`. The report also returns `stackReport.evidence`, a token tied to `stackDiscounts` and `stackImpls` proving those claims passed. Later, SQL translation requires that token before relying on `total: true`. If a claim were false, `checkOperation` would fail with a concrete counterexample. For derived operations and list reductions over custom operations, see [Define an operation and check its laws](./custom-operations.md).

## Add domain types that enforce units and order

Plain integers let callers mix currencies or compare tier labels alphabetically. `@doeixd/metakit/domain` attaches domain annotations to Effect Schemas so TypeScript rejects unit mismatches and MetaKit readers understand the domain meaning.

This snippet defines a currency-tagged USD Schema with `Money.make` (storing minor units, i.e., cents), a ranked tier enum with `OrderedEnum.make` (`bronze < silver < gold`), a non-negative `Cents` range, and an `Order` Schema:

```ts
import { Money, OrderedEnum } from '@doeixd/metakit/domain'

const Usd = Money.make('USD')
const Tier = OrderedEnum.make(['bronze', 'silver', 'gold'])
const Cents = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100_000_000 }))

const Order = Schema.Struct({
  subtotal: Cents,
  tier: Tier.schema,
  promoBps: Bps,
})

const formatted = Money.format(Usd, Money.minor(Usd, 8_500))
```

`formatted` is `'85.00 USD'`. Passing a `Money.make('EUR')` value into `Money.format(Usd, ...)` fails to compile. `Tier.schema` is the Effect Schema for the enum, and `Tier.gte(path, 'silver')` builds a MetaKit comparison expression using the declared rank order rather than string order.

## Group operations into a language and make them pipeable

Add a second operation (`applyBps`, where `'up'`/`'down'` monotonicity means higher amount raises output while higher discount lowers output), then group both operations into a named family with `Language.make`. `Language.complete` verifies that your JavaScript implementation table covers every operation in the language (see [Write your own language, store or protocol](./custom-language-and-protocol.md) for composing and restricting languages).

Use Effect’s `pipe` to pass a typed field from `Path.from(Order)` into an operation. `Kit.dualLanguage` lets callers write both `op(a, b)` and `pipe(a, op(b))`. It puts the piped value at argument index 0. Use `Kit.dual(op, { self: 1 })` to put it at index 1, as in `pipe(b, applyBpsTo(a))`. Pass the implementations to `Expr.eval` as `{ foreign: checkedImpls }`.

```ts
import { pipe } from 'effect'
import { Expr, Path } from '@doeixd/metakit'
import * as Kit from '@doeixd/metakit/kit'
import * as Language from '@doeixd/metakit/language'

const applyBps = Operation.define({
  id: 'billing.applyBps',
  args: [Cents, Bps],
  returns: Cents,
  claims: { monotone: ['up', 'down'], total: true },
})

const BillingLanguage = Language.make({
  billing: { stackDiscounts, applyBps },
})

const checkedImpls = Language.complete(
  BillingLanguage,
  Operation.implementations(
    'billing-js',
    Operation.implement(stackDiscounts, (a, b) => Math.min(10_000, a + b)),
    Operation.implement(applyBps, (amount, bps) => amount - Math.trunc((amount * bps) / 10_000)),
  ),
)

const applyReport = Conformance.checkOperation(applyBps, checkedImpls)
const fullStackReport = Conformance.checkOperation(stackDiscounts, checkedImpls)

const Billing = Kit.dualLanguage(BillingLanguage)
const applyBpsTo = Kit.dual(applyBps, { self: 1 })

const $order = Path.from(Order)
const sampleOrder = { subtotal: 10_000, tier: 'gold' as const, promoBps: 2500 }

const discountedExpr = pipe($order.subtotal, Billing.billing.applyBps(1500))
const fromRateExpr = pipe($order.promoBps, applyBpsTo($order.subtotal))

const discountedResult = Expr.eval(discountedExpr, sampleOrder, { foreign: checkedImpls })
const rateResult = Expr.eval(fromRateExpr, sampleOrder, { foreign: checkedImpls })
```

`discountedResult` is `8500` and `rateResult` is `7500`. Because `Kit.dual` requires an explicit `self` index, non-commutative operations like `applyBps` never silently swap operands.

## Write a pipeable helper over built-in operators

When a combinator can be expressed directly with MetaKit's built-in operators (`Ord.gt`, `Expr.when`) instead of a custom operation, write it with Effect's `Function.dual`. Type its inputs with `Kit.TermInput<T>` (an expression or plain literal of `T`) and its return type with `Kit.StrictExpr<Args, R>` (which merges required environments across arguments and adds `null` to the result only when an argument can be `null`):

```ts
import { Function } from 'effect'
import { Ord } from '@doeixd/metakit'

const capAt: {
  <const Cap extends Kit.TermInput<number | null>>(
    cap: Cap,
  ): <const Val extends Kit.TermInput<number | null>>(
    value: Val,
  ) => Kit.StrictExpr<readonly [Val, Cap], number>
  <
    const Val extends Kit.TermInput<number | null>,
    const Cap extends Kit.TermInput<number | null>,
  >(
    value: Val,
    cap: Cap,
  ): Kit.StrictExpr<readonly [Val, Cap], number>
} = Function.dual(
  2,
  (value: Kit.TermInput<number | null>, cap: Kit.TermInput<number | null>) =>
    Expr.when(Ord.gt(value, cap), { then: cap, else: value }),
)

const cappedExpr = pipe($order.subtotal, Billing.billing.applyBps(1500), capAt(5_000))
const cappedResult = Expr.eval(cappedExpr, sampleOrder, { foreign: checkedImpls })
```

`cappedResult` is `5000`. Because `capAt` expands straight into `Ord.gt` and `Expr.when`, SQL translation and static checkers read through it without needing an extra custom operation or implementation binding.

## Refer to definitions by value instead of strings

Passing raw string keys like `'vip'` across your API loses type inference and lets typos or names from another domain slip past the compiler. `Kit.refs(owner, defs)` converts a record of definitions into frozen typed `Ref` handles carrying their `owner`, literal `name`, definition (`def`), and canonical address string (`["owner","name"]`).

Each `Ref` implements Effect's `Equal`, `Hash`, and `PrimaryKey`. Its `PrimaryKey` text matches `@doeixd/metakit/address` byte-for-byte, so caches and storage stores key definitions and row addresses with one format. Call `Kit.resolve(collection, ref, callerLabel)` to check at runtime that `ref` came from that exact `collection` object (identity check), and use `Kit.table` + `Kit.lookup` for exhaustive lookup tables keyed by `Ref` values:

```ts
import { PrimaryKey } from 'effect'

const Coupons = Kit.refs('billing.coupon', {
  welcome: { bps: 1000, minSubtotal: 2_000 },
  vip: { bps: 2000, minSubtotal: 5_000 },
  bulk: { bps: 1500, minSubtotal: 10_000 },
})

const CouponLabels = Kit.table(Coupons, [
  [Coupons.welcome, 'Welcome 10%'],
  [Coupons.vip, 'VIP 20%'],
  [Coupons.bulk, 'Bulk 15%'],
])

const couponBps = (
  subtotal: Kit.Expr<typeof Order.Type, number>,
  coupon: Kit.RefOf<typeof Coupons>,
) => {
  const { def } = Kit.resolve(Coupons, coupon, 'Billing.couponBps')
  return Expr.when(Ord.gte(subtotal, def.minSubtotal), { then: def.bps, else: 0 })
}

const vipKey = PrimaryKey.value(Coupons.vip)
const vipLabel = Kit.lookup(CouponLabels, Coupons.vip)
const vipRate = Expr.eval(couponBps($order.subtotal, Coupons.vip), sampleOrder)
```

`vipKey` is `'["billing.coupon","vip"]'`, `vipLabel` has the exact literal type `'VIP 20%'`, and `vipRate` is `2000`. Passing a raw string `'vip'` or a `Ref` from another `Kit.refs(...)` set is a compile error on that argument, and `Kit.resolve` throws at runtime if a ref from a separate `Kit.refs('billing.coupon', ...)` call is supplied. Omitting any coupon in `Kit.table` fails to compile, naming the missing key.

## Build dependency-ordered definitions that carry their reader

TypeScript cannot infer the types of a single object literal whose properties reference each other. `Kit.staged` splits definitions into ordered `.step(...)` calls: each step receives `base` (your starting context) and `derived` (every member declared in earlier steps). Forward references and cycles cannot be written, and redefining a key fails on the colliding line.

To keep browser bundles small, decouple generic consumers from specific evaluators. Declare a typed symbol slot with `Kit.readerSlot<Reader>()(id)` and attach a reader to the built value via `carry: [slot, reader]` (or `Kit.carry(value, slot, reader)` later). A generic function like `evaluateField` extracts the reader with `Kit.readerOf(builtPlan, EvalSlot)` without importing `checkedImpls` or `Expr.eval`, so a page only ships the readers of the constructors it actually runs:

```ts
import { Num } from '@doeixd/metakit'

type PlanEvaluator = <Env, A>(expr: Kit.Expr<Env, A>, env: Env) => A
const EvalSlot = Kit.readerSlot<PlanEvaluator>()('billing/eval')

const plan = <S extends Schema.Top, const Name extends string>(schema: S, name: Name) =>
  Kit.staged<Kit.Expr<S['Type'], unknown>>()(Path.from(schema), {
    owner: name,
    carry: [EvalSlot, (expr, env) => Expr.eval(expr, env, { foreign: checkedImpls })],
  })

const evaluateField = <
  Owner extends string,
  Env,
  Acc extends Readonly<Record<string, Kit.Expr<Env, unknown>>>,
  K extends keyof Acc & string,
  A,
>(
  builtPlan: Kit.Carried<
    Kit.StagedPlan<Owner, Kit.PathAccessor<Env, Env>, Acc, Kit.Expr<Env, unknown>>,
    'billing/eval',
    PlanEvaluator
  >,
  env: NoInfer<Env>,
  ref: Kit.Ref<NoInfer<Owner>, K, Kit.Expr<NoInfer<Env>, A>>,
): A => {
  const resolved = Kit.resolve(builtPlan.refs, ref, 'Billing.evaluateField')
  return Kit.readerOf(builtPlan, EvalSlot)(resolved.def, env)
}

const checkoutPlan = plan(Order, 'billing.checkout')
  .step(({ base }) => ({
    loyaltyBps: Expr.when(Tier.gte(base.tier, 'gold'), {
      then: 1000,
      else: Expr.when(Tier.gte(base.tier, 'silver'), { then: 500, else: 0 }),
    }),
  }))
  .step(({ base, derived }) => ({
    effectiveBps: pipe(derived.loyaltyBps, Billing.billing.stackDiscounts(base.promoBps)),
  }))
  .step(({ base, derived }) => ({
    discounted: pipe(base.subtotal, Billing.billing.applyBps(derived.effectiveBps), capAt(50_000)),
  }))
  .step(({ derived }) => ({
    freeShipping: Ord.gte(derived.discounted, 5_000),
    shipping: Expr.when(Ord.gte(derived.discounted, 5_000), { then: 0, else: 499 }),
  }))
  .step(({ derived }) => ({
    total: Num.add(derived.discounted, derived.shipping),
  }))
  .build()

const checkoutTotal = evaluateField(checkoutPlan, sampleOrder, checkoutPlan.refs.total)
const getsFreeShipping = evaluateField(checkoutPlan, sampleOrder, checkoutPlan.refs.freeShipping)
```

Calling `.build()` seals the stages into a `StagedPlan` with typed `refs` (`checkoutPlan.refs.total`, `checkoutPlan.refs.freeShipping`) and attaches `EvalSlot`. `checkoutTotal` is `6500` (inferred as `number`) and `getsFreeShipping` is `true` (inferred as `boolean`), with no annotations or casts at the call sites. Putting `NoInfer<Owner>` on `ref` keeps TypeScript from merging two plan owners into a union, so passing a ref from another plan fails to compile.

## Lower custom operations and plans to SQL on the server

Keep SQL translation (lowering) in a server-only file so browser bundles import none of `@doeixd/metakit/sql` or `@doeixd/metakit/operation/sql`. Use `piece` (a tagged template that only accepts other `SqlPiece` fragments, preventing SQL injection) to declare SQLite and Postgres translations, verify dialect coverage with `LanguageSql.sql`, and attach a second server-only slot (`SqlSlot`) with `Kit.carry`:

```ts
import { Result } from 'effect'
import * as LanguageSql from '@doeixd/metakit/language/sql'
import { lowering, lowerings, piece, type SqlDialect } from '@doeixd/metakit/operation/sql'
import type { LowerUnsupportedError } from '@doeixd/metakit/pass'
import * as Sql from '@doeixd/metakit/sql'

const billingSql = lowerings(
  lowering(stackDiscounts, {
    sqlite: (a, b) => piece`MIN(10000, (${a} + ${b}))`,
    postgres: (a, b) => piece`LEAST(10000, (${a} + ${b}))`,
  }),
  lowering(applyBps, {
    sqlite: (amount, bps) => piece`(${amount} - ((${amount} * ${bps}) / 10000))`,
    postgres: (amount, bps) => piece`(${amount} - ((${amount} * ${bps}) / 10000))`,
  }),
)

const pgLowerings = LanguageSql.sql(BillingLanguage, 'postgres', billingSql)
const verified = Expr.RewritePolicy.verified([
  ...fullStackReport.evidence,
  ...applyReport.evidence,
])

type PlanSqlLowerer = (
  expr: Kit.Expr<never, boolean | null>,
  dialect: SqlDialect,
) => Result.Result<Sql.SqlFragment, LowerUnsupportedError>

const SqlSlot = Kit.readerSlot<PlanSqlLowerer>()('billing/sql')
const sqlPlan = Kit.carry(checkoutPlan, SqlSlot, (expr, dialect) =>
  Sql.toWhere(expr, {
    dialect,
    rowPrefix: Path.root(),
    foreign: LanguageSql.sql(BillingLanguage, dialect, billingSql),
    rewritePolicy: verified,
  }),
)

const pgWhere = Kit.readerOf(sqlPlan, SqlSlot)(sqlPlan.refs.freeShipping.def, 'postgres')
```

`pgLowerings` confirms every operation in `BillingLanguage` has a Postgres lowering, and `pgWhere` returns a `Result.succeed` holding a `SqlFragment` (`{ text, params }`) using `LEAST(10000, ...)` and parameterized placeholders (`$1`, `$2`, ...). `rowPrefix: Path.root()` tells `Sql.toWhere` that fields like `subtotal` live directly on the table row, and `rewritePolicy: verified` passes the conformance evidence proving `stackDiscounts` and `applyBps` never throw on valid inputs.

## Rewrite your terms once for every target

A rule such as "the promotion is at least the welcome and bulk coupons stacked" calls `stackDiscounts(1000, 500)` on every row the database reads, though its answer is always `1500`. Worse, the other places a rule runs cannot read a custom operation at all: `Compile` (`@doeixd/metakit/compile`, which turns a rule into a plain JavaScript function) has no code for it and throws, and the prover (`@doeixd/metakit/prove`, which checks a rule holds for every value a Schema accepts) leaves any goal that calls it undecided.

Write the rewrite once and hand it to each **target**, each place MetaKit translates a rule into: JavaScript, SQL and the prover. Every target runs a rule's **term** (its tree of nodes, `Path.nodeOf(expr)`) through a **front** before it translates it. A front is a pipeline of **passes**, each a small step from a term to a term with a name (`id`) and a `version`. The standard front, `Kit.Front.standard`, holds one pass: `Kit.Normalize.pass`, MetaKit's own, which writes a literal `-0` as `0` and `undefined` as `null`. You add your pass after it, and give the resulting front to every target as its `front` option.

Declare the pass with `Kit.Pass.rewrite({ id, version, rewrite })`, where `rewrite` takes a term and returns one. `Kit.Front.bottomUp(rule)` builds that function from a rule about one node: the rule is asked of every node, children first, and returns the node it was given where it has nothing to change. A node is one of a few kinds: `Node.$is('Call')(node)` tests for a call, whose `op` is the operation called and `args` its argument nodes, and `Node.Lit({ value })` builds a literal. Test which operation a call is by comparing `node.op` with the operation's own `descriptor` (every `Operation.define` result has one), never its id as a string. `Kit.Pipeline.after(Kit.Normalize.pass, yours)` places your pass right after the pass you name, found by value:

```ts
import { Node } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'

const isBps = Schema.is(Bps)

const foldStacked = Kit.Pass.rewrite({
  id: 'billing.foldStacked',
  version: 1,
  rewrite: Kit.Front.bottomUp(node => {
    if (!Node.$is('Call')(node) || node.op !== stackDiscounts.descriptor) return node
    const [a, b] = node.args
    return a !== undefined && b !== undefined && Node.$is('Lit')(a) && Node.$is('Lit')(b) &&
      isBps(a.value) && isBps(b.value)
      ? Node.Lit({ value: Math.min(10_000, a.value + b.value) })
      : node
  }),
})

const billingFront = Kit.Front.standard.pipe(Kit.Pipeline.after(Kit.Normalize.pass, foldStacked))

const bigPromo = Ord.gte($order.promoBps, Billing.billing.stackDiscounts(1000, 500))
const bigPromoCheck = Compile.expr(bigPromo, { front: billingFront })
const bigPromoAnswer = bigPromoCheck(sampleOrder)
const bigPromoWhere = Sql.toWhere(bigPromo, {
  dialect: 'postgres',
  rowPrefix: Path.root(),
  foreign: pgLowerings,
  front: billingFront,
})
```

`bigPromoAnswer` is `{ ok: true, value: true }`. Without `front`, `Compile.expr(bigPromo)` throws a `LowerUnsupportedError` (the error every target gives for a part it cannot translate) saying `the custom operation billing.stackDiscounts@1 has no lowering`. `bigPromoWhere` is `Result.succeed({ text: '("promoBps" >= $1::bigint)', params: [1500] })`; without the front, its text adds `1000` and `500` with `LEAST(10000, …)`, the Postgres lowering above, on every row.

The prover takes the same option. `Prove.invariant(Order, Ord.lte($order.promoBps, Billing.billing.stackDiscounts(9_000, 1_000)), { front: billingFront })` proves the goal, which it leaves undecided without the front. `Sql.toValue`, `Sql.toUpdate`, `Compile.transition` and `Compile.machine` take `front` too. Where SQL is given values in advance (the `env` option, or a step's input), it fills them in before your pass runs, so your pass also folds the constants they make.

`foldStacked` folds only arguments `Bps` accepts. A literal it refuses, such as `10_001`, is left in the term, and evaluation refuses it as it would have.

### Hold the rewrite to the same answers

A rewrite must change no answer, and the place to check that is a test. `Law.same` from `@doeixd/metakit/pass/laws` takes your pass and a list of `cases`, each a term (`input`) and the environments (`envs`) to evaluate it under. It runs the pass on each term, evaluates the term before (`evaluateInput`) and after (`evaluateOutput`) under each environment, and fails on the first disagreement. It also fails, with `UncheckedLaw`, when there was nothing to compare: no case, a case with no environment, or a pass that declined every case. An answer is a value, `null`, or a refusal: evaluation's reason for not giving a value, such as an argument its Schema does not accept. Here `evaluate` turns a refusal into text, so a refusal must match a refusal (`Result` and `Expr` are imported above):

```ts
import { Law } from '@doeixd/metakit/pass/laws'

const evaluate = (node: Node.Node, order: typeof Order.Type) =>
  Result.match(
    Expr.evalResult(Expr.fromNode<typeof Order.Type, unknown>(node), order, {
      foreign: checkedImpls,
    }),
    { onSuccess: value => value, onFailure: refusal => `refused: ${refusal.reason}` },
  )

const stackedTerms = [0, 500, 10_000, 10_001, -1].flatMap(a =>
  [0, 500, 9_999].map(b => Path.nodeOf(stackDiscounts(a, b))),
)

const foldLaw = Law.same({
  pass: foldStacked,
  cases: stackedTerms.map(input => ({ input, envs: [sampleOrder] })),
  evaluateInput: evaluate,
  evaluateOutput: evaluate,
})
```

`foldLaw` is `Result.succeed({ checked: 15, declined: 0 })`: all 15 terms, those with `10_001` and `-1` included, gave the same answer before and after (`declined` counts terms a pass failed on, which a rewrite never does). Had `foldStacked` dropped the `Math.min` cap, the law would fail with `[billing.foldStacked@1] breaks same: case 5 disagrees with the reference`: case 5 is `stackDiscounts(500, 9_999)`, which the broken pass folds to `10499` where evaluation gives `10000`. Draw your terms from your own language's operations, with literals inside and outside their Schemas, so the law sees every kind of answer. The billing example's test does this with a seeded generator ([`examples/metakit/test/billing-rewrite.test.ts`](../../examples/metakit/test/billing-rewrite.test.ts)).

Change `version` whenever you change what the pass writes. `@doeixd/metakit/sql/stored` keeps SQL it compiled in a store you provide, keyed by each pass's `id@version` (here `metakit.specialize@1->metakit.normalize@1->billing.foldStacked@1->metakit.sql.lower@1`), so a new version compiles the statement again instead of serving the old text.

## Make it generic

You often need the same definition at several Schemas: a ledger entry whose amount is in cents (`Cents`, as in "Add domain types that enforce units and order" above) and the same entry with the amount in basis points (`Bps`, as in "Define a primitive operation and check its laws"). Copying the definition per Schema lets the copies drift, so write it once and apply it to a Schema.

An expression or operation value has no type variable inside it. In this section "generic" always means a TypeScript function over a Schema, a factory or an operation's `over`, that returns a concrete expression, operation or machine on each call. The evaluator and the SQL compiler (see "Lower custom operations and plans to SQL on the server" below) only ever see what the call returned, a plain definition at that Schema.

The snippets below build on each other: a later one reuses the names `larger`, `largerImpls`, `ledger`, `inCents`, `inBps`, `Cents` and `Bps` from the earlier ones, and each states its own imports.

### A family: one function from a Schema to a record

An operation can be declared over a Schema. In `Operation.define`, `over` is a function that takes the Schema the operation is used at and returns its `args`, `returns` and `claims` (the properties that `Conformance.checkOperation` tests: `commutative` means `larger(a, b)` equals `larger(b, a)`, `idempotent` means `larger(a, a)` equals `a`, `associative` means grouping does not change the result). `larger` itself is then not yet an operation: its type is a function from a Schema to an operation, shown in the comment after its definition below. `larger(amount)` returns the operation at the Schema `amount`, and you call that like any operation, which is why a use reads `larger(amount)(x, y)`; the call returns an expression (a `CallResult`), not a number.

You write one implementation for all instantiations, with `Operation.implement(larger, …)`. Its function is typed at `over`'s constraint, so `a` and `b` are plain numbers, and each instantiation checks its own Schema around the call. `over` takes `S extends Schema.Codec<number>` (a Schema that decodes to a number). That is fine here because `over` only passes `S` on, as an argument type and a return type. It would fail if `over` built a struct with `S` as a field and then read the struct's fields, which is the limit at the end of this section.

```ts
import { Schema } from 'effect'
import { Path } from '@doeixd/metakit'
import * as Operation from '@doeixd/metakit/operation'

const Cents = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100_000_000 }))
const Bps = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10_000 }))

const larger = Operation.define({
  id: 'billing.larger',
  over: <S extends Schema.Codec<number>>(of: S) => ({
    args: [of, of],
    returns: of,
    claims: { commutative: true, idempotent: true, associative: true },
  }),
})

// larger: <S extends Schema.Codec<number>>(of: S) =>
//   Operation<'billing.larger', 1, readonly [S, S], S, 'strict', { commutative: true, ... }>

const largerImpls = Operation.implementations(
  'billing-larger-js',
  Operation.implement(larger, (a, b) => (a > b ? a : b)),
)

const ledger = <A extends number>(amount: Schema.Codec<A>) => {
  const Entry = Schema.Struct({ id: Schema.String, amount, limit: amount })
  const $entry = Path.from(Entry)
  return {
    Entry,
    larger: larger(amount),
    atLeastLimit: larger(amount)($entry.amount, $entry.limit),
  }
}

const inCents = ledger(Cents)
const inBps = ledger(Bps)
// inCents.larger: Operation<'billing.larger', 1, readonly [Codec<number>, Codec<number>], Codec<number>, 'strict', ...>
// inCents.atLeastLimit: CallResult<{ readonly id: string; readonly amount: number; readonly limit: number }, Codec<number>, 'strict', never>
```

`ledger` is a family. Neither call is annotated: `inCents.Entry` and `inBps.Entry` are ordinary Schemas, `inCents.larger` is the operation at `Cents` (its type is in the comment above; `Schema.Codec<A>` reads `Cents` as a number Schema), and `inCents.atLeastLimit` is an expression over an entry. Passing a text Schema is an error on that argument:

```ts
import { Schema } from 'effect'

// Reuses `ledger` from above.
// @ts-expect-error text is not a number Schema
ledger(Schema.String)
```

A law on a family is checked once per instantiation. The claims above are about the numbers a Schema admits, so a pass at one Schema says nothing about another. Run `checkOperation` on each, and evaluate an expression by passing the implementation table as `foreign`, as earlier in this guide:

```ts
import * as Conformance from '@doeixd/metakit/conformance'
import { Expr } from '@doeixd/metakit'

// Reuses `inCents`, `inBps` and `largerImpls` from above.
const centsReport = Conformance.checkOperation(inCents.larger, largerImpls)
const bpsReport = Conformance.checkOperation(inBps.larger, largerImpls)
const raised = Expr.eval(
  inCents.atLeastLimit,
  { id: 'x', amount: 5, limit: 8 },
  { foreign: largerImpls },
)
```

```ts
centsReport.ok // true
bpsReport.ok // true
raised // 8
```

Each report's `evidence` belongs to its own instantiation.

### A machine factory: one function from a Schema to a machine

A `Transition` describes one state change as data: `state` and `input` are Schemas, `when` is a boolean expression (the condition under which it applies) and `apply` lists the writes. `Transition.make` returns a transition. Its `when` and `apply` callbacks receive `state` and `input` as paths, which are expressions that name a field and do not hold its value, so `Transition.set(state.value, x)` records a write of `x` to that field. A `Machine` groups named transitions over one state Schema, and `Machine.make` returns one. [Declare your `update`](./declare-update.md) teaches both from the start.

A machine factory takes its parameter as `Schema.Codec<A>` (a Schema whose decoded type is `A`) and constrains `A` to what the body needs. The body may do with `A` what that constraint allows, as in any TypeScript function. With `A extends number`, the counter below compares `A` with `Ord.gte` (an ordering comparison, which returns a boolean expression), adds one with `Num.add` (number arithmetic, which returns a number expression) into a number place, and gets a new `A` from `larger(payload)`, the operation at the factory's Schema, written to the `A` place:

```ts
import { Schema } from 'effect'
import { Num, Ord, Path, Transition } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'

// Reuses `larger` and `Cents` from above.
const counter = <A extends number>(payload: Schema.Codec<A>) => {
  const Counter = Schema.Struct({ value: payload, changes: Schema.Number })
  const set = Transition.make({
    state: Counter,
    input: Schema.Struct({ value: payload }),
    when: ({ state, input }) => Ord.gte(input.value, state.value),
    apply: ({ state, input }) => [
      Transition.set(state.value, larger(payload)(input.value, state.value)),
      Transition.set(state.changes, Num.add(state.value, 1)),
    ],
  })
  return { Counter, machine: Machine.make({ state: Counter, transitions: { set } }) }
}

const balance = counter(Cents)
const Wallet = Schema.Struct({ owner: Schema.String, balance: balance.Counter })
const walletBalance = Machine.lift(Path.from(Wallet).balance, balance.machine)
```

`Machine.lift` returns the machine's transitions rewritten to read and write the `balance` field of a `Wallet`, so `walletBalance.transitions.set` is a transition over the wallet. Each bullet names the constraint it assumes:

- With `A extends number`, a computed number is not an `A`: `Transition.set(state.value, Num.add(state.value, 1))` is an error, since the sum is a `number` and the place holds an `A`. Get a new `A` from `larger(payload)`, as above.
- With `A` unconstrained, you can move a value from one place to another and compare two paths with `Eq.is` (an equality comparison), but `Num.add` is an error: nothing says `A` is a number. The same holds for `A extends string`.
- With `K extends 'a' | 'b'` (a parameter that is one of two literal strings), `Eq.is` of a path against the literal `'a'` is an error, because a literal is not a `K`. Compare it with another path of `K`.

```ts
import { Schema } from 'effect'
import { Eq, Num, Path } from '@doeixd/metakit'

export const unconstrained = <A>(payload: Schema.Codec<A>) => {
  const $ = Path.from(Schema.Struct({ a: payload, b: payload }))
  // @ts-expect-error nothing says A is a number
  Num.add($.a, 1)
  return Eq.is($.a, $.b)
}

export const literal = <K extends 'a' | 'b'>(kind: Schema.Codec<K>) => {
  const $ = Path.from(Schema.Struct({ k: kind, j: kind }))
  // @ts-expect-error 'a' is not a K
  Eq.is($.k, 'a')
  return Eq.is($.k, $.j)
}
```

Where a body needs more than its constraint gives, move the value in the generic factory and place a concrete machine with `Machine.lift`: a machine written for `Schema.Number` computes on a number.

### The one limit: a Schema parameter as a field of a struct you build

Take the parameter as `Schema.Codec<A>`, as above, and not as the Schema type itself. A struct built with a field whose type is a type parameter hides all of its fields from TypeScript, so with `payload: P` and `P extends Schema.Top` (Effect's base type of every Schema) this access is an error:

```ts
import { Schema } from 'effect'
import { Path } from '@doeixd/metakit'

export const holds = <P extends Schema.Top>(payload: P) => {
  const $ = Path.from(Schema.Struct({ value: payload, count: Schema.Number }))
  // This line is the error: Property 'count' does not exist on type 'PathAccessor<View<{ readonly value: P; ... }>>',
  // because the struct's fields are hidden while P is a type parameter.
  // @ts-expect-error
  return $.count
}
```

The cause is in Effect, not MetaKit: its `Struct` type decides each field's optionality with a conditional on the field's Schema, and TypeScript cannot resolve a conditional on a type parameter until the call. A constraint that is a decoder, `S extends Schema.Codec<number>`, fails the same way:

```ts
import { Schema } from 'effect'
import { Path } from '@doeixd/metakit'

export const holdsCodec = <S extends Schema.Codec<number>>(payload: S) => {
  const $ = Path.from(Schema.Struct({ value: payload, count: Schema.Number }))
  // This line is the error, for the same reason.
  // @ts-expect-error
  return $.count
}
```

A Schema parameter held inside a list keeps the fields: here `row` is the Schema parameter, and both `$.items` and an element's field are reachable:

```ts
import { Schema } from 'effect'
import { Arr, Path } from '@doeixd/metakit'

export const listOf = <R extends Schema.Top>(row: R) => {
  const $ = Path.from(Schema.Struct({ items: Schema.Array(row), total: Schema.Number }))
  return [$.items, $.total] as const
}

export const totalQty = <Row extends { readonly qty: number }>(row: Schema.Codec<Row>) => {
  const $ = Path.from(Schema.Struct({ items: Schema.Array(row) }))
  return Arr.sum($.items, item => item.qty)
}
```

How to constrain a parameter you also decode with is in [Writing a generic helper over a Schema](./generic-schema-helpers.md#when-the-parameter-is-a-field-of-a-struct-you-build), which this section does not repeat.

## Test the whole language with one harness

Run `Syntax.testLanguage` from `@doeixd/metakit/syntax` in your test suite to check four things in one pass: portable JSON encoding/decoding of expressions (artifacts), deterministic SHA-256 content hashes (fingerprints), agreement between original and decoded evaluation on sample inputs (differential evaluation), and JavaScript plus SQL dialect readiness:

```ts
import { Effect } from 'effect'
import * as Syntax from '@doeixd/metakit/syntax'

const languageReport = await Effect.runPromise(
  Syntax.testLanguage({
    language: BillingLanguage,
    foreign: checkedImpls,
    lowerings: billingSql,
    dialects: ['sqlite', 'postgres'],
    cases: [
      Syntax.testCase({
        name: 'checkout-discounted',
        env: { order: Order },
        result: Cents,
        expr: Expr.in({ order: Order }, ({ order }) =>
          pipe(
            order.subtotal,
            Billing.billing.applyBps(Billing.billing.stackDiscounts(order.promoBps, 500)),
            capAt(50_000),
          ),
        ),
        samples: [
          { order: { subtotal: 10_000, tier: 'silver', promoBps: 1000 } },
          { order: { subtotal: 100_000, tier: 'gold', promoBps: 500 } },
        ],
      }),
    ],
  }),
)
```

`languageReport.passed` is `true`, `languageReport.failures` is `[]`, and `languageReport.cases[0]` reports `evidence: 'tested'`, `jsReady: true`, and `sqlReady: { sqlite: true, postgres: true }`. Keep `@doeixd/metakit/syntax`'s `testLanguage` and `@doeixd/metakit/conformance` in tests, and import `dual` and `dualLanguage` from `@doeixd/metakit/kit` in production code so browser bundles stay small.

## Pick utility types for your own combinators

Import shared MetaKit utility types from `@doeixd/metakit/kit` instead of reaching across internal subpaths:

- **Combinator inputs and results:** `TermInput<A>` (expression or literal of `A`), `StrictExpr<Args, R>` (null-strict combinator return type), `EnvOfAll<Args>` / `EnvOfValues<V>` (intersect required environments), `NullOfAll<Args>` (propagated nullability), `NoInferEach<A>` (prevent union widening without breaking discrimination).
- **Schemas and paths:** `SchemaOf` (constraint for generic helpers that both compose and decode a Schema), `EnvOf<Shape>` (map a Schema record to its value record), `Path`, `PathAccessor`, `StatePath`, `Read`, `Field`, `Selector`, and `PartialEnv`.
- **References, carriers, and builders:** `Ref`, `Refs`, `RefOf`, `RefOwner`, `RefName`, `RefDef`, `RefTable`, `AddressText`, `ReaderSlot`, `Carried`, `ReaderOf`, `StagedBuilder`, `StagedPlan`, `NoCollisions` (report duplicate keys on the colliding line), and `ExactKeys` (reject excess keys on the offending line).
- **Higher-level MetaKit definitions:** `@doeixd/metakit/kit` also re-exports the core types for `Operation`, `Language`, `Transition`, `Machine` (`MessageOf`, `StateOf`, `InputOf`, `EmitOf`, `Arms`, `ArmOf`), `Fn`, and `Policy` (`PolicyEnv`, `Rules`, `RuleOf`).

## Where to go next

- Need derived operations from checked functions (`Fn`) or list reductions over custom operations? Read [Define an operation and check its laws](./custom-operations.md).
- Need to compose languages, restrict to a browser-safe subset, or test a custom storage adapter? Read [Write your own language, store or protocol](./custom-language-and-protocol.md).
- Want to read the full runnable billing language with its runtime and type tests? Open [`examples/metakit/src/billing/index.ts`](../../examples/metakit/src/billing/index.ts) and [`examples/metakit/test/billing.test.ts`](../../examples/metakit/test/billing.test.ts).
