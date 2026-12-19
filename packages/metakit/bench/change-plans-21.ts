/**
 * W12 item 21's benchmark: a total over keyed accounts kept under a transfer
 * between two keys, a change carried through three operators, one proof for
 * a family of values, and a decider's answer kept in an `EvidenceStore`.
 * Run from this package: `npx tsx bench/change-plans-21.ts`.
 */
import { Effect, Result, Schema } from 'effect'
import { Arr, Bool, Eq, Expr, Num, Ord, Path, Transition } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Change from '@doeixd/metakit/change'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Prove from '@doeixd/metakit/prove'

const Small = Schema.Int.check(Schema.isBetween({ minimum: -1_000_000, maximum: 1_000_000 }))
const Account = Schema.Struct({ id: Schema.String, balance: Small })
const Accounts = Arr.keyed(Account, each => each.id)
const State = Schema.Struct({ accounts: Accounts, price: Small, qty: Small, a: Small, b: Small })
const Move = Schema.Struct({
  from: Schema.String,
  to: Schema.String,
  amount: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
})
const $ = Path.from(State)
const facts = Abstract.facts({ state: State, input: Move })

const Transfer = Transition.make({
  state: State,
  input: Move,
  when: ({ state, input }) =>
    Bool.and(
      Bool.and(
        Arr.any(state.accounts, account => Eq.is(account.id, input.from)),
        Arr.any(state.accounts, account => Eq.is(account.id, input.to)),
      ),
      Bool.not(Eq.is(input.from, input.to)),
    ),
  apply: ({ state, input }) => [
    Transition.patchWhere(
      state.accounts,
      account => Bool.or(Eq.is(account.id, input.from), Eq.is(account.id, input.to)),
      account => ({
        balance: Expr.when(Eq.is(account.id, input.from), {
          then: Num.sub(account.balance, input.amount),
          else: Num.add(account.balance, input.amount),
        }),
      }),
    ),
  ],
})
const AddQty = Transition.make({
  state: State,
  input: Move,
  apply: ({ state, input }) => [Transition.set(state.qty, Num.add(state.qty, input.amount))],
})
const total = Arr.sum($.accounts, account => account.balance)
const line = Num.mul(Num.add(Num.mul($.price, $.qty), Num.mul($.qty, 500)), 2)

/** Median microseconds per call over `rounds` rounds of `per` calls, after one warm-up round. */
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
/** Median milliseconds of an Effect over `rounds` runs, after one warm-up run. */
const timeEffect = async (run: () => Effect.Effect<unknown>, rounds = 5): Promise<number> => {
  await Effect.runPromise(run())
  const samples: Array<number> = []
  for (let round = 0; round < rounds; round++) {
    const start = performance.now()
    await Effect.runPromise(run())
    samples.push(performance.now() - start)
  }
  samples.sort((x, y) => x - y)
  return samples[Math.floor(samples.length / 2)]!
}

const fmt = (n: number) => (n < 10 ? n.toFixed(3) : n < 1000 ? n.toFixed(1) : n.toFixed(0))
const planOf = (transition: typeof Transfer, value: Expr.Expr<typeof State.Type, unknown>) =>
  Effect.runSync(Change.plan(transition, value, { facts }))

console.log(`Node ${process.version}, ${process.platform}`)
console.log('\nDeciding a plan (warm, median µs per pair):')
for (const [name, transition, value] of [
  ['Transfer vs total over accounts (Keep by rows)', Transfer, total],
  ['AddQty vs (price·qty + qty·500)·2 (Update by a term)', AddQty, line],
] as const) {
  const plan = planOf(transition, value)
  console.log(`  ${name}: ${plan._tag}, ${fmt(time(() => planOf(transition, value), 20, 9))} µs`)
}

for (const size of [1_000, 100_000]) {
  const accounts = Keyed.make(
    Accounts,
    Array.from({ length: size }, (_, i) => ({ id: `k${i}`, balance: i % 97 })),
  )
  const state = { accounts, price: 120, qty: 7, a: 0, b: 0 }
  const input = { from: 'k1', to: `k${size - 1}`, amount: 10 }
  const per = size > 10_000 ? 5 : 100
  console.log(`\n${size.toLocaleString('en')} accounts (median µs per step):`)
  const after = Result.getOrThrow(Transition.step(Transfer, state, input)).state
  const plan = planOf(Transfer, total)
  const held = Expr.eval(total, state)
  console.log(
    `  total under Transfer: evaluate ${fmt(time(() => Expr.eval(total, after), per))}, next (${plan._tag}) ${fmt(time(() => Change.next(plan, { held, before: { state, input }, evaluate: () => Expr.eval(total, after) }), per))}`,
  )
  console.log(`  the step itself: ${fmt(time(() => Transition.step(Transfer, state, input), per))}`)
}

{
  const state = { accounts: Keyed.make(Accounts, []), price: 120, qty: 7, a: 0, b: 0 }
  const input = { from: 'x', to: 'y', amount: 3 }
  const after = Result.getOrThrow(Transition.step(AddQty, state, input)).state
  const plan = planOf(AddQty, line)
  if (plan._tag !== 'Update') throw new Error(`expected an Update, got ${plan._tag}`)
  const held = Expr.eval(line, state)
  console.log('\nA change through three operators (median µs per step):')
  console.log(
    `  evaluate ${fmt(time(() => Expr.eval(line, after)))}, next by a term ${fmt(time(() => Change.next(plan, { held, before: { state, input }, evaluate: () => Expr.eval(line, after) })))}`,
  )
}

// One proof for a family: values over a shared total, no facts, so only the decider keeps it.
const Pair = Schema.Struct({ a: Small, b: Small })
const pair$ = Path.from(Pair)
const Amount = Schema.Struct({ amount: Small })
const Shuffle = Transition.make({
  state: Pair,
  input: Amount,
  apply: ({ state, input }) => [
    Transition.set(state.a, Num.sub(state.a, input.amount)),
    Transition.set(state.b, Num.add(state.b, input.amount)),
  ],
})
const family = Array.from({ length: 8 }, (_, i) =>
  i % 2 === 0
    ? Num.mul(Num.add(pair$.a, pair$.b), i + 2)
    : Ord.gte(Num.add(pair$.a, pair$.b), i * 10),
)
const z3 = Prove.changeDecider({ timeoutMs: 30_000 })
let questions = 0
const countedZ3: Change.Decider = question =>
  Effect.suspend(() => {
    questions++
    return z3(question)
  })
console.log('\nOne proof for eight values over a shared total, over Z3 (median ms):')
const planTogether = (decide: Change.Decider) =>
  Change.plans({ transitions: [Shuffle], values: family }, { decide })
const planApart = (decide: Change.Decider) =>
  Effect.forEach(family, value => Change.plan(Shuffle, value, { decide }))
const asked = async (run: Effect.Effect<unknown>) => {
  questions = 0
  await Effect.runPromise(run)
  return questions
}
const togetherAsked = await asked(planTogether(countedZ3))
const apartAsked = await asked(planApart(countedZ3))
const together = await timeEffect(() => planTogether(z3))
const apart = await timeEffect(() => planApart(z3))
console.log(
  `  planned together: ${fmt(together)} ms, ${togetherAsked} questions; one by one: ${fmt(apart)} ms, ${apartAsked} questions`,
)

// A decider's answer kept in an EvidenceStore.
const Counter = Schema.Struct({
  count: Schema.Int.check(Schema.isBetween({ minimum: -1000, maximum: 1000 })),
})
const Bump2 = Transition.make({
  state: Counter,
  input: Schema.Struct({}),
  apply: ({ state }) => [Transition.set(state.count, Num.add(state.count, 2))],
})
const even = Eq.is(Num.rem(Path.from(Counter).count, 2), 0)
const parity = () => Change.plan(Bump2, even, { decide: z3 })
console.log('\nParity under +2 over Z3 (median ms per plan):')
console.log(`  asked each time: ${fmt(await timeEffect(parity))} ms`)
console.log(
  `  served from an EvidenceStore: ${fmt(await timeEffect(() => parity().pipe(Effect.provide(Artifact.EvidenceStore.layerMemory)), 1))} ms cold`,
)
{
  const warm = Effect.gen(function* () {
    yield* parity()
    const start = performance.now()
    for (let i = 0; i < 20; i++) yield* parity()
    return (performance.now() - start) / 20
  }).pipe(Effect.provide(Artifact.EvidenceStore.layerMemory))
  console.log(`  served from an EvidenceStore, warm: ${fmt(await Effect.runPromise(warm))} ms`)
}
