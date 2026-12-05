// Area 3: the reader functions of the rule 26 migration.
import { Option, Schema } from 'effect'
import { Eq, Expr, Num, Ord, Transition } from '@doeixd/metakit'
import * as Rows from '@doeixd/metakit/aggregates'
import * as Fn from '@doeixd/metakit/fn'
import * as Machine from '@doeixd/metakit/machine'
import * as Policy from '@doeixd/metakit/policy'
import { expectTypeOf } from 'vitest'
import { Reserve, StockMachine } from './head/test/support/stockRecords.js'

// --- Machine.update / Machine.dispatch ------------------------------------
const stock = { sku: 's', onHand: 9, reserved: 0 }
const [next, emitted] = Machine.update(StockMachine, stock, { _tag: 'Reserve', input: { qty: 1 } })
expectTypeOf(next).toEqualTypeOf<{
  readonly sku: string
  readonly onHand: number
  readonly reserved: number
}>()
expectTypeOf(emitted[0]!._tag).toEqualTypeOf<'Reserved' | 'LowStock'>()
// @ts-expect-error a state missing a field
Machine.update(StockMachine, { sku: 's', onHand: 9 }, { _tag: 'Reserve', input: { qty: 1 } })
// @ts-expect-error the input's qty is a number
Machine.update(StockMachine, stock, { _tag: 'Reserve', input: { qty: '1' } })
// The message alone does not widen the machine's State (NoInfer holds it to the machine).
const dispatched = Machine.dispatch(StockMachine, stock, { _tag: 'Reserve', input: { qty: 1 } })
if (dispatched._tag === 'Success') expectTypeOf(dispatched.success.state).toEqualTypeOf(next)

// --- Fn.run ---------------------------------------------------------------
const double = Fn.make({ n: Schema.Int }, ({ n }) => Num.mul(n, 2))
expectTypeOf(Fn.run(double, { n: 2 })).toEqualTypeOf<number>()
// @ts-expect-error a string for an Int parameter
Fn.run(double, { n: '2' })
// @ts-expect-error a parameter the Fn does not take
Fn.run(double, { n: 2, m: 3 })
const withReturns = Fn.make(
  { a: Schema.String, b: Schema.optional(Schema.String) },
  ({ a }) => a,
).returns(Schema.String)
expectTypeOf(Fn.run(withReturns, { a: 'x' })).toEqualTypeOf<string>()
const label = Fn.make({ x: Schema.Int }, ({ x }) =>
  Expr.when(Ord.gt(x, 0), { then: 'pos', else: 'neg' }),
)
expectTypeOf(Fn.run(label, { x: 1 })).not.toBeAny()
type LabelOut = ReturnType<
  typeof Fn.run<
    typeof label extends Fn.Fn<infer P, infer _R> ? P : never,
    typeof label extends Fn.Fn<infer _P, infer R> ? R : never
  >
>
expectTypeOf<LabelOut>().not.toBeUnknown()

// --- Policy.allow ---------------------------------------------------------
const Doc = Schema.Struct({ owner: Schema.String, public: Schema.Boolean })
const Who = Schema.Struct({ id: Schema.String })
const policy = Policy.make({
  row: Doc,
  principal: Who,
  rules: ({ row, principal }) => ({
    read: Expr.any(row.public, Eq.is(row.owner, principal.id)),
    write: Eq.is(row.owner, principal.id),
  }),
})
expectTypeOf(
  Policy.allow(policy, policy.rules.read, {
    row: { owner: 'a', public: false },
    principal: { id: 'a' },
  }),
).toEqualTypeOf<boolean>()
// @ts-expect-error a rule is a typed reference, never its name
Policy.allow(policy, 'read', { row: { owner: 'a', public: false }, principal: { id: 'a' } })
// @ts-expect-error the principal lacks its id
Policy.allow(policy, policy.rules.read, { row: { owner: 'a', public: false }, principal: {} })
const other = Policy.make({
  row: Doc,
  principal: Who,
  rules: ({ row }) => ({ read: Eq.is(row.public, true) }),
})
// A rule of another policy over the same Schemas: types accept it, the runtime throws (ruleOf checks identity).
Policy.allow(policy, other.rules.read, {
  row: { owner: 'a', public: false },
  principal: { id: 'a' },
})

// --- Rows.evaluate --------------------------------------------------------
const Entry = Schema.Struct({
  id: Schema.String,
  amount: Schema.NullOr(Schema.Int),
  ok: Schema.Boolean,
})
const rows: ReadonlyArray<typeof Entry.Type> = []
expectTypeOf(
  Rows.evaluate(
    Rows.sum(Entry, $ => $.amount),
    rows,
  ),
).toEqualTypeOf<number>()
expectTypeOf(Rows.evaluate(Rows.count(Entry), rows)).toEqualTypeOf<number>()
expectTypeOf(
  Rows.evaluate(
    Rows.min(Entry, $ => $.amount),
    rows,
  ),
).toEqualTypeOf<Option.Option<number>>()
expectTypeOf(
  Rows.evaluate(
    Rows.every(Entry, $ => $.ok),
    rows,
  ),
).toEqualTypeOf<boolean>()
Rows.evaluate(
  Rows.sum(Entry, $ => $.amount),
  // @ts-expect-error rows of another shape
  [{ id: 'x' }],
)
// Count's RowOf: `contribution` exists on Count, so rows are checked for count too.
// @ts-expect-error rows of another shape for count
Rows.evaluate(Rows.count(Entry), [{ nope: 1 }])

// Transition.step as a reader beside Machine.dispatch keeps the same inference.
expectTypeOf(Transition.step(Reserve, stock, { qty: 1 })).not.toBeAny()
