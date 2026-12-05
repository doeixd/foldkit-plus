import { Schema } from 'effect'
import { Expr } from '@doeixd/metakit'
import * as Rows from '@doeixd/metakit/aggregates'
import { Decimal, Money } from '@doeixd/metakit/domain'

// The scale a value is formatted at is its own.
Decimal.format(Decimal.units(12345, 4), { scale: 4 })
// @ts-expect-error a scale-4 value cannot be formatted at scale 2
Decimal.format(Decimal.units(12345, 4), { scale: 2 })
// @ts-expect-error the scale is required
Decimal.format(Decimal.units(12345, 4))

// The currency and the scale come from the Schema; nothing is repeated.
const Usd = Money.make('USD')
const Eur = Money.make('EUR')
const Usd3 = Money.make('USD', { scale: 3 })
const usd3: Money.MoneyValue<'USD', 3> = Money.minor(Usd3, 12345)
Money.format(Usd3, usd3)
// @ts-expect-error a scale-3 amount cannot be formatted under a scale-2 Schema
Money.format(Usd, usd3)
// @ts-expect-error a EUR amount cannot be formatted under USD
Money.format(Usd, Money.minor(Eur, 1))
// @ts-expect-error a currency code is not the Schema
Money.format('USD', Money.minor(Usd, 1))
// @ts-expect-error a currency code is not the Schema
Money.minor('USD', 1)
// @ts-expect-error a currency code is not the Schema
Money.parse('USD', '1.00')

const Line = Schema.Struct({
  price: Decimal.make({ scale: 2 }),
  rate: Decimal.make({ scale: 4 }),
  net: Money.make('USD'),
  other: Money.make('EUR'),
})

// `Decimal.mul` states each operand's own scale and types the result by `scale`.
const taxed: Expr.Expr<{ readonly row: typeof Line.Type }, Decimal.DecimalValue<2>> = Expr.in(
  { row: Line },
  ({ row }) => Decimal.mul(row.price, row.rate, { leftScale: 2, rightScale: 4, scale: 2 }),
)
void taxed
Expr.in({ row: Line }, ({ row }) =>
  // @ts-expect-error the left operand has scale 2, not 4
  Decimal.mul(row.price, row.rate, { leftScale: 4, rightScale: 4, scale: 2 }),
)
Expr.in({ row: Line }, ({ row }) =>
  // @ts-expect-error the right operand has scale 4, not 2
  Decimal.mul(row.price, row.rate, { leftScale: 2, rightScale: 2, scale: 2 }),
)

// `Money.mul` keeps the amount's currency and scale; the rate's scale is its own.
const vat: Expr.Expr<{ readonly row: typeof Line.Type }, Money.MoneyValue<'USD', 2>> = Expr.in(
  { row: Line },
  ({ row }) => Money.mul(row.net, row.rate, { rateScale: 4 }),
)
void vat
Expr.in({ row: Line }, ({ row }) =>
  // @ts-expect-error the rate has scale 4, not 2
  Money.mul(row.net, row.rate, { rateScale: 2 }),
)

// Money and Decimal share their operations, brand-checked the same way.
Expr.in({ row: Line }, ({ row }) =>
  // @ts-expect-error EUR cannot be compared with USD
  Money.isNot(row.net, row.other),
)
Expr.in({ row: Line }, ({ row }) =>
  // @ts-expect-error scale 4 cannot meet scale 2
  Decimal.min(row.price, row.rate),
)

// A sum keeps the contribution's type: a sum of USD is USD, and so are its deltas.
const Ledger = Schema.Struct({ net: Usd, note: Schema.String })
const total = Rows.sum(Ledger, $ => $.net)
const identity: Money.MoneyValue<'USD', 2> = total.identity
const delta: Money.MoneyValue<'USD', 2> = Rows.insertDelta(total, {
  net: Money.minor(Usd, 1),
  note: '',
})
void identity
void delta
// @ts-expect-error a sum reads a number, not text
Rows.sum(Ledger, $ => $.note)
