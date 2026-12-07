/**
 * W12 item 3's benchmark: what a change plan costs to decide, and what following
 * it saves per step, on a cart (a keyed list of lines, their count and total, a
 * transfer between two fields, a threshold) at 1,000 and 100,000 rows.
 * Run from this package: `npx tsx bench/change-plans.ts`.
 */
import { Effect, Result, Schema } from 'effect'
import { Arr, Expr, Num, Ord, Path, Transition } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Change from '@doeixd/metakit/change'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Kept from '@doeixd/metakit/kept'
import * as Machine from '@doeixd/metakit/machine'

const Small = Schema.Int.check(Schema.isBetween({ minimum: -1_000_000, maximum: 1_000_000 }))
const Line = Schema.Struct({ id: Schema.String, qty: Small, price: Small })
const Lines = Arr.keyed(Line, each => each.id)
const Cart = Schema.Struct({ lines: Lines, a: Small, b: Small, balance: Small })
const Amount = Schema.Struct({
  id: Schema.String,
  amount: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
})
const $ = Path.from(Cart)
const facts = Abstract.facts({ state: Cart, input: Amount })

const Bump = Transition.make({
  state: Cart,
  input: Amount,
  apply: ({ state, input }) => [
    Transition.patch(state.lines, input.id, row => ({ qty: Num.add(row.qty, 1) })),
  ],
})
const Transfer = Transition.make({
  state: Cart,
  input: Amount,
  apply: ({ state, input }) => [
    Transition.set(state.a, Num.sub(state.a, input.amount)),
    Transition.set(state.b, Num.add(state.b, input.amount)),
  ],
})
const Deposit = Transition.make({
  state: Cart,
  input: Amount,
  apply: ({ state, input }) => [
    Transition.set(state.balance, Num.add(state.balance, input.amount)),
  ],
})
const count = Arr.count($.lines)
const total = Arr.sum($.lines, row => Num.mul(row.qty, row.price))
const both = Num.add($.a, $.b)
const rich = Ord.gte($.balance, 1000)

/** Median microseconds per call over `rounds` rounds of `per` calls. */
const time = (run: () => unknown, per = 200, rounds = 15): number => {
  for (let i = 0; i < per; i++) run()
  const samples: Array<number> = []
  for (let round = 0; round < rounds; round++) {
    const start = performance.now()
    for (let i = 0; i < per; i++) run()
    samples.push(((performance.now() - start) * 1000) / per)
  }
  samples.sort((x, y) => x - y)
  return samples[Math.floor(samples.length / 2)]!
}

const fmt = (us: number) => (us < 10 ? us.toFixed(3) : us < 1000 ? us.toFixed(1) : us.toFixed(0))

const planOf = <I>(
  transition: Transition.Transition<typeof Cart.Type, I>,
  value: Expr.Expr<typeof Cart.Type, unknown>,
) => Effect.runSync(Change.plan(transition, value, { facts }))

console.log(`Node ${process.version}, ${process.platform}`)
console.log('\nDeciding a plan (warm, median µs per pair):')
for (const [name, transition, value] of [
  ['Bump vs count (Unaffected)', Bump, count],
  ['Transfer vs a + b (Preserved, Linear)', Transfer, both],
  ['Deposit vs balance >= 1000 (Conditional)', Deposit, rich],
  ['Bump vs total (Delta)', Bump, total],
  ['Transfer vs total (Unaffected)', Transfer, total],
] as const) {
  const plan = planOf(transition, value)
  console.log(`  ${name}: ${plan._tag}, ${fmt(time(() => planOf(transition, value), 20, 9))} µs`)
}

for (const size of [1_000, 100_000]) {
  const rows = Array.from({ length: size }, (_, i) => ({
    id: `l${i}`,
    qty: i % 7,
    price: 100 + (i % 13),
  }))
  const state = { lines: Keyed.make(Lines, rows), a: 500, b: 500, balance: 1200 }
  const input = { id: `l${size >> 1}`, amount: 10 }
  const per = size > 10_000 ? 5 : 100
  console.log(`\n${size.toLocaleString('en')} rows (median µs per step):`)

  const after = Result.getOrThrow(Transition.step(Bump, state, input)).state
  const countPlan = planOf(Bump, count)
  console.log(
    `  count under Bump: evaluate ${fmt(time(() => Expr.eval(count, after), per))}, follow (${countPlan._tag}) ${fmt(time(() => Change.follow(countPlan, size, () => Expr.eval(count, after)), per))}`,
  )

  const kept = Kept.fromExpr(total)
  const start = Kept.initPipeline(
    kept.pipeline,
    rows.map(row => [row.id, row] as const),
    state,
  )
  const observed = Result.getOrThrow(Machine.stepObserved(Bump, state, input))
  const keep = () =>
    Kept.pipelineOutcome(
      Kept.stepPipeline(
        start,
        Kept.deltasFromObserved(['lines'], state.lines, observed.state.lines, observed.writes),
      ).state,
    )
  console.log(
    `  total under Bump: evaluate ${fmt(time(() => Expr.eval(total, after), per))}, delta (${planOf(Bump, total)._tag}) ${fmt(time(keep, per))}`,
  )

  const moved = Result.getOrThrow(Transition.step(Transfer, state, input)).state
  const bothPlan = planOf(Transfer, both)
  console.log(
    `  a + b under Transfer: evaluate ${fmt(time(() => Expr.eval(both, moved)))}, follow (${bothPlan._tag}) ${fmt(time(() => Change.follow(bothPlan, 1000, () => Expr.eval(both, moved))))}`,
  )
  const deposited = Result.getOrThrow(Transition.step(Deposit, state, input)).state
  const richPlan = planOf(Deposit, rich)
  console.log(
    `  balance >= 1000 under Deposit, held true: evaluate ${fmt(time(() => Expr.eval(rich, deposited)))}, follow (${richPlan._tag}) ${fmt(time(() => Change.follow(richPlan, true, () => Expr.eval(rich, deposited))))}`,
  )
  console.log(
    `  the step itself (Bump): ${fmt(time(() => Transition.step(Bump, state, input), per))}`,
  )
}
