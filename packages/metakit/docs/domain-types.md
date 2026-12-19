# Model domain types and row aggregates

Using plain `number` for money, `Date` for calendar dates, and plain strings for ordered statuses lets subtle bugs compile: adding USD to EUR, shifting a due date across a timezone boundary, or sorting `"pro"` after `"free"` alphabetically.

`@doeixd/metakit/domain`, a subpath of the `@doeixd/metakit` package (`pnpm add @doeixd/metakit effect`), gives you branded integer-backed Effect Schemas, `Money`, `Decimal`, `CalendarDay` and `OrderedEnum`, whose operations are exact integer arithmetic in JavaScript, in SQL and in the Z3 solver. `@doeixd/metakit/aggregates` adds row summaries (`sum`, `count`, `min`, `max`, `every`, `any`) that update by adding or removing one row's contribution (a delta) instead of adding every row again, and `@doeixd/metakit/aggregates/sql` compiles them to SQL.

The code blocks continue one file: `Schema`, `Expr`, `Num` and the first block's imports stay in scope. `Expr.refine` attaches a rule to a Schema as data, `Expr.in` builds an expression over named inputs, and `Expr.eval` runs one in memory.

## Currency-safe money (`Money`) and fixed-scale decimals (`Decimal`)

`Money.make(currency, options)` creates an integer-backed Effect `Schema` in minor units (cents by default, `scale: 2`). `Money.add` and `Money.sub` require both operands to share the same currency and scale at compile time. For dimensionless fixed-scale numbers (tax rates, weights, percentages), use `Decimal.make({ scale })`. Both store a safe integer count of units of `10^-scale` and offer the same operations: `add`, `sub`, `neg`, `mulInt` (multiply by a whole number), `mul` (multiply by a decimal, below), `min`, `max`, `lt`, `lte`, `gt`, `gte`, `is`, `isNot`, `between`, `parse` and `format`.

```ts
import { Schema } from 'effect'
import { Expr, Num } from '@doeixd/metakit'
import { Decimal, Money } from '@doeixd/metakit/domain'

const Usd = Money.make('USD')
const Invoice = Schema.Struct({
  subtotal: Usd,
  discount: Usd,
}).pipe(Expr.refine($ => Expr.all(Num.gte($.subtotal, 0), Num.lte($.discount, $.subtotal))))

const totalExpr = Expr.in({ row: Invoice }, ({ row }) => Money.sub(row.subtotal, row.discount))
const total = Expr.eval(totalExpr, {
  row: { subtotal: Money.minor(Usd, 25_00), discount: Money.minor(Usd, 5_00) },
})
const text = Money.format(Usd, total)
// total -> 2000 (typed as MoneyValue<'USD', 2>), text -> '20.00 USD'

const tax = Decimal.roundHalfEven(150, 100) // 2 (banker's rounding)
void tax
```

What happened: `Money.minor(Usd, 25_00)` builds 25.00 USD as the integer 2500, `Money.sub` took one amount from the other as integers, and `Money.format` wrote 2000 back as `'20.00 USD'`. `Decimal.roundHalfEven(150, 100)` rounds 150 / 100 = 1.5 to the even neighbour, 2.

Passing a `Money.make('EUR')` field to `Money.sub` alongside a `USD` field is a TypeScript error, and so is formatting an amount under the Schema of another currency or scale. `Money.minor(money, amount)`, `Money.parse(money, text)` and `Money.format(money, amount)` take the `Money.make` Schema first and read the currency and the scale from it, so you state neither again (a currency code string is a type error, and a Schema that is not a `Money.make` one throws); `Decimal.format(value, { scale })` takes the scale the value's type carries. `Money.minor`, `Decimal.units`, `parse` and `roundHalfEven` refuse anything that is not a safe integer (beyond ±(2^53 - 1) units a JavaScript number is no longer exact), and `format` throws on one.

### Multiplying two amounts

`Decimal.mul(left, right, { leftScale, rightScale, scale })` multiplies two decimals into one at `scale`, rounding half-even (an exact half goes to the even neighbour, so repeated roundings do not drift upward). `Money.mul(amount, rate, { rateScale })` multiplies an amount by a decimal rate into the amount's currency and scale. You state each operand's scale because the stored integer does not carry it; the types refuse a scale that is not the operand's own, and an operand read from a field is checked against its Schema.

```ts
const Line = Schema.Struct({ net: Usd, vat: Decimal.make({ scale: 3 }) })
const vatExpr = Expr.in({ row: Line }, ({ row }) => Money.mul(row.net, row.vat, { rateScale: 3 }))
const vat = Expr.eval(vatExpr, {
  row: { net: Money.minor(Usd, 12_35), vat: Decimal.units(200, 3) },
})
// vat -> 247 (2.47 USD: 12.35 x 0.200)
```

Both build one core operation, `num.mulScaled` (`Num.mulScaled(left, right, { shift })` builds it directly, with the number of decimal places the product moves down: `leftScale + rightScale - scale`, or a negative number to move it up). Its operands are integer counts of units, the product `a * b` is computed exactly in integers, and a missing operand gives `null`. The product, an operand and the result must each stay within ±(2^53 − 1): anything else is refused, not rounded and not `null` (`Expr.evalResult` returns the refusal, `Expr.eval` throws it, and a rule that meets one does not hold). The product is checked before it is rounded, so `MAX_SAFE_INTEGER` units at scale 2 times `1.00` is refused although its result would fit. Each reader either does what evaluation does or refuses by name:

| Reader | What it does with a decimal product |
| --- | --- |
| `Expr.eval`, `Expr.judge` and partial evaluation | Exact, as above. `Expr.judge` answers `False` for a product it refuses, the refusal as its witness. |
| `@doeixd/metakit/sql` and `@doeixd/metakit/drizzle` (SQLite and Postgres) | Integer arithmetic only: an exact half goes to the even neighbour on both, and the answer is `NULL` where evaluation refuses. Postgres forms the product as `numeric`, which cannot overflow, and SQLite carries an overflowing product on as a float that lands past the bound, so neither raises nor returns a wrong number. A column that is not known to be an integer (a `Schema.Finite` field, say) is refused by name; use a `Schema.Int`, `Decimal` or `Money` field. |
| The interval and zone checker (`Abstract`) | Bounds the result from the operands' intervals, rounding each end half-even. It says a product has a value only where the operands are integers and the product stays in range, so a rule over unbounded operands is not proved. |
| The Z3 prover (`@doeixd/metakit/prove`) | Exact over integers, with the solver's `div` and `mod`. A product of two unbounded fields is non-linear, so the solver may give up and answer `Unknown`; an operand that is not an integer sort is `Unknown`. |
| `Rows.sum` (`@doeixd/metakit/aggregates`) | Takes a decimal product as its contribution, as it takes any integer-valued expression. |

```ts
import * as Rows from '@doeixd/metakit/aggregates'

const totalVat = Rows.sum(Line, $ => Money.mul($.net, $.vat, { rateScale: 3 }))
Rows.evaluate(totalVat, [{ net: Money.minor(Usd, 12_35), vat: Decimal.units(200, 3) }])
// 247
```

SQL returns `NULL` for a refused product. A `Opt.isNone` test of a row's decimal product lowers to SQL that returns true for a missing operand and `NULL` for overflow. A `WHERE` clause keeps only rows where the test gives true.

SQL also tests for refusal inside `Opt.getOrElse`, `Eq.is`, `Eq.isNot`, `Eq.in`, `Bool.or`, negated `Bool.and`, a `Match` with a fallback, and related-row folds. For example, when a comparison refuses, `Bool.or` gives `NULL` even if its other branch is true. If SQL cannot express an operand's refusal at one of these positions, lowering names it in `LowerUnsupportedError`. A custom operation that may refuse inside `Opt.getOrElse` gives this error even with a registered SQL implementation.

`Num.add`, `Num.sub` and `Num.mul` use the same range tests. A refused operand or result past ±(2^53 − 1) gives `NULL` in SQL for both integer and `Schema.Finite` fields. Lowering evaluates arithmetic over request values alone before generating SQL and reports any refusal at that point.

`opProperties` declares no property of `num.mulScaled`. Commutativity holds (either order gives one answer, which a test checks) but no reader reads it for this operation. The unit that leaves a product alone is `10^shift`, which depends on the call and which one row of the table cannot name, and the result is monotone in an operand only for operands of one sign, where the checker reads a direction that holds for every value.

## Timezone-free dates (`CalendarDay`)

`CalendarDay.schema` stores calendar dates as integer days since `1970-01-01` (no hours, minutes, or local timezone offsets).

```ts
import { CalendarDay } from '@doeixd/metakit/domain'

const Booking = Schema.Struct({
  checkIn: CalendarDay.schema,
  checkOut: CalendarDay.schema,
}).pipe(Expr.refine($ => CalendarDay.before($.checkIn, $.checkOut)))

const checkIn = CalendarDay.parseIsoUnsafe('2026-06-01')
const checkOut = CalendarDay.parseIsoUnsafe('2026-06-05')
const valid = Schema.is(Booking)({ checkIn, checkOut })
const shown = CalendarDay.toIso(checkOut)
// valid -> true, shown -> Result.succeed('2026-06-05')
```

`CalendarDay.fromIso` and `CalendarDay.toIso` cover years 0001 to 9999 (`CalendarDay.earliest` to `CalendarDay.latest`). Both return a `Result`: `fromIso` fails on a day the month does not have, and `toIso` on a day outside that range or one that is not an integer. The Schema itself holds any safe integer.

`CalendarDay.addDays` and `CalendarDay.diffDays` lower directly to integer `num.add` and `num.sub`, so the zone checker (a built-in arithmetic prover) and Z3 can prove date-range invariants like `checkOut = checkIn + nights` preserves `checkIn < checkOut`.

## Pass domain values between copies of MetaKit

Each copy of MetaKit exports its own `CalendarDayBrand`, `DecimalScaleBrand`, and `MoneyBrand` symbols. If two packages load different copies, pass the integer value and call `Schema.decodeUnknownSync` with the receiving copy's domain Schema. Use `CalendarDay.schema` for epoch days, or construct the `Decimal` or `Money` Schema with the original scale and, for money, currency. The integer alone carries neither scale nor currency.

## Ordered statuses (`OrderedEnum`)

`OrderedEnum.make(values)` creates a literal-union Schema whose order is its declaration order, with `rank`, `lt`, `lte`, `gt`, `gte`, and `between` helpers that lower to `Expr.match` over integer ranks.

```ts
import { OrderedEnum } from '@doeixd/metakit/domain'

const Plan = OrderedEnum.make(['free', 'pro', 'enterprise'] as const)
const canUseSso = Expr.in({ plan: Plan.schema }, ({ plan }) => Plan.gte(plan, 'pro'))

Expr.eval(canUseSso, { plan: 'free' }) // false
Expr.eval(canUseSso, { plan: 'enterprise' }) // true
```

Because `OrderedEnum` lowers to `Match` over integer ranks, the built-in checkers prove monotonicity (for example, upgrading from `free` to `pro` increases `Plan.rank`) synchronously without calling Z3.

## Row aggregates (`@doeixd/metakit/aggregates`)

`@doeixd/metakit/aggregates` distinguishes two kinds of summaries:

- **Group aggregates** (`Rows.sum`, `Rows.count`) can undo a row's contribution, so inserts, deletes, and updates each take one step, however many rows there are, via `insertDelta`, `deleteDelta`, and `updateDelta`. The delta is exact only over integers (with floats, `0.1 + 0.2 + 0.3 - 0.2` is `0.4000000000000001`), so `Rows.sum` accepts only an integer-valued contribution: `Schema.Int`, `Money` and `Decimal` fields and integer literals, through `+`, `-`, `*`, negation, `Expr.when` and `Expr.match`. Anything else (a `Schema.Number` field, `0.5`) throws where the aggregate is defined.
- **Min, max, every and any** (`Rows.min`, `Rows.max`, `Rows.every`, `Rows.any`) cannot undo a row: an insert takes one step, and a delete of the row that held the answer must look at the remaining rows again.

Which kind an aggregate is comes from what its fold keeps, in `foldProperties` (exported from `@doeixd/metakit`): `sum` and `count` are commutative, associative and invertible over the integers, and `min`, `max`, `every` and `any` are not invertible.

Missing values get SQL's answers: `sum`, `min` and `max` skip a `null`, `sum` of no rows is `0`, and `min` and `max` of no rows are `Option.none()`. A row whose predicate is unknown counts as failing `every` and as not matching `any` or `count`.

`evaluate` gives the same answer as the same fold written in an expression (`Arr.sum`, `Arr.any` and the rest): it throws the `Refusal` that fold refuses with. A `NaN` or an infinity in `sum`, `min` or `max` is refused (`non-finite`); declare the field `Schema.Int` or `Schema.Finite` if it should never hold one. A row whose predicate is refused (`$.a + $.b` past the safe range) refuses `any` only when no other row matches, and `every` only when no other row fails.

```ts
import { Result } from 'effect'
import * as Rows from '@doeixd/metakit/aggregates'
import * as RowsSql from '@doeixd/metakit/aggregates/sql'

const Entry = Schema.Struct({ amount: Schema.Int, active: Schema.Boolean })
const activeSum = Rows.sum(Entry, $ => Expr.when($.active, { then: $.amount, else: 0 }))

const rows = [
  { amount: 100, active: true },
  { amount: 40, active: false },
]
const initial = Rows.evaluate(activeSum, rows) // 100
const inserted = Rows.insertDelta(activeSum, { amount: 25, active: true })
const afterInsert = Rows.apply(activeSum, initial, inserted) // 125
const { value, refused } = Result.getOrThrow(RowsSql.toSql(activeSum, { dialect: 'postgres' }))
// value: a CASE around the sum that is NULL when the total is out of range.
// value.params -> [0], the parameter for else: 0.
// refused: Option.some of the SQL that is true when the total is out of range.
```

To sum a plain column, pass it as the contribution: `Rows.sum(Entry, $ => $.amount)`.

`RowsSql.toSql` gives two expressions for one `SELECT` list: `value`, and `refused`, which is true where `evaluate` would throw. Write `refused` after `value` and bind `[...value.params, ...refused.params]`. A sum skips null contributions and is zero over no rows. An exact final total outside the JavaScript safe integer range is refused: `value` is SQL `NULL` and `refused` is true. A row whose contribution refuses (`$.amount + 1` past the safe range) refuses the aggregate in the same way, where SQL alone would skip it as a null, except that `any` and `every` are answered when another row decides them, and `sum`, `min` and `max` are refused over a NaN or an infinity, as `evaluate` is. A sum is also refused where a row's contribution is not a safe integer, a fraction or an integer past the safe range stored in a column whose Schema rejects it: `evaluate` adds such values as floating-point numbers in the order it holds the rows, so its total depends on that order, which SQL does not keep. `refused` is `Option.none()` when nothing can refuse. PostgreSQL accumulates in `NUMERIC` and converts a safe total to `DOUBLE PRECISION` for the driver.

For SQLite, pass `sqliteSum: { maxRows, maxAbsContribution }` and enforce those bounds for each group. The product must fit a signed 64-bit integer so SQLite can sum the contributions in any order. If you cannot guarantee the bounds, use the in-memory fold or PostgreSQL. SQLite answers `every` and `any` with `0` or `1`.
