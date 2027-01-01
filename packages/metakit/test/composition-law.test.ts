/**
 * W12 item 69 phase 0b (row 270 I, rule 44): the composition shapes. Each row
 * of `support/compositionShapes.ts` hands one feature's output to another
 * with no annotation, and the readers of the crossing are held to the
 * reference there: a step to `Transition.run`, a term to `Expr.evalResult`, a
 * kept view to fresh evaluation, a journal to its replay. A reader agrees,
 * declines by name where the `declines` list expects it, or disagrees; a
 * disagreement must be a `known` one keyed by its issue, and each known one
 * and each expected decline must still be found, so a fix shows here. Each
 * row is drawn a counted number of times (rule 24).
 */
import { inspect } from 'node:util'
import { Effect, Match, Option, pipe, Redacted, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Expr, Num, Opt, Ord, Path, Rec, Transition, Verdict } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import { Text } from '@doeixd/metakit/domain'
import * as Journal from '@doeixd/metakit/journal'
import * as Visible from '@doeixd/metakit/journal/visible'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'
import * as Migration from '@doeixd/metakit/migration'
import * as Pairs from '@doeixd/metakit/pairs'
import { compositionShapes as rows } from './support/compositionShapes.js'
import {
  agrees,
  caught,
  declined,
  disagreementsOf,
  lawCase,
  referenceOutcome,
  refused,
  show,
  value,
  type Outcome,
} from './support/holdLaw.js'
import { seeded } from './support/holdLawCases.js'
import { shapeCounts } from './support/shapes.js'

/** A row of the composition table, referred to by the row itself. */
type Row = (typeof rows)[keyof typeof rows]

const seed = 20261219
const draws = 24

/** What one reader answered against the reference on one drawn case. */
interface Found {
  readonly row: Row
  readonly reader: string
  readonly fixture: string
  readonly want: Outcome
  readonly got: Outcome
}

/** A disagreement the code still gives, keyed by the issue that reports it. */
interface Known {
  readonly issue: number
  readonly row: Row
  readonly reader: string
  readonly why: string
}

/** A reader expected to decline by name on a row, and why. */
interface Decline {
  readonly row: Row
  readonly reader: string
  readonly why: RegExp
}

const known: ReadonlyArray<Known> = []

/**
 * The declines the readers give on the table today. Each is a crossing a
 * cold build met as a refusal (the dogfood triage table's open rows), not a
 * wrong answer: rule 24 lets a reader decline by name.
 */
const declines: ReadonlyArray<Decline> = [
  // Build 13: the checks of `Schema.DateTimeUtc` and `Schema.BigDecimal` have no lowering.
  { row: rows.effectDataInStep, reader: 'Compile.machine', why: /check (that )?has no plain form/ },
  // An observed write carries no Effect data type exactly, so the step is refused as `Unobservable`.
  { row: rows.effectDataInStep, reader: 'Machine.stepObserved', why: /^Unobservable$/ },
  // Build 4: a root `Expr.refine` has no lowering.
  {
    row: rows.refinedRootSchema,
    reader: 'Compile.machine',
    why: /a state Schema whose whole check has no plain form/,
  },
  // Build 13: disjoint writes under a root refine are left Unknown, not proved to commute.
  {
    row: rows.refinedRootSchema,
    reader: 'Pairs.commutes',
    why: /a check over "\$" reads what both write/,
  },
]

/** A finding as a replayable line: the row, the reader, the fixture and both answers. */
const printed = ({ row, reader, fixture, want, got }: Found): string =>
  `${row.label} | ${reader} | ${fixture} | want ${inspect(want, { depth: 5 })} | got ${inspect(got, { depth: 5 })}`

/** A refused step, by the kind of its refusal (`Guard`, `Invalid`, …), which every step reader names. */
interface Why {
  readonly why: { readonly _tag: string }
}

/** The step's outcome as the reference gives it: the state left, or the kind of refusal. */
const stepOutcome = (stepped: Result.Result<unknown, Why>): Outcome =>
  Result.match(stepped, { onSuccess: value, onFailure: ({ why }) => refused(why._tag) })

/** A step reader's state or refusal, or a decline where it threw a named refusal. */
const stateOf = (stepped: () => Result.Result<{ readonly state: unknown }, Why>): Outcome =>
  caught(() => stepOutcome(Result.map(stepped(), ({ state }) => state)))

/**
 * `Machine.stepObserved`'s state, as `stateOf` reads a step, except that a
 * write it cannot carry exactly (`Unobservable`) is the decline it documents.
 */
const observedOf = (
  stepped: () => Result.Result<{ readonly state: unknown }, Transition.Refused>,
): Outcome =>
  caught(() =>
    Result.match(stepped(), {
      onSuccess: ({ state }) => value(state),
      onFailure: ({ why }) =>
        Match.value(why).pipe(
          Match.tag('Unobservable', () => declined('Unobservable')),
          Match.orElse(other => refused(other._tag)),
        ),
    }),
  )

/** `Compile.machine`'s step, as `stateOf` reads a step. */
const compiledStep = (
  answer: () =>
    | { readonly ok: true; readonly state: unknown }
    | { readonly ok: false; readonly why: { readonly _tag: string } },
): Outcome =>
  caught(() => {
    const got = answer()
    return got.ok ? value(got.state) : refused(got.why._tag)
  })

const Order = Schema.Struct({
  tenant: Text.wellFormed,
  n: Schema.Int,
  paid: Schema.Boolean,
  cents: Schema.Int,
})
const OrderKey = Schema.Tuple([Text.wellFormed, Schema.Int])

/** The orders machine and its kept view, over a list keyed by a tuple of two fields. */
const ordersCase = () => {
  const Orders = Arr.keyed(
    Order,
    Key.by(o => [o.tenant, o.n]),
  )
  const State = Schema.Struct({ orders: Orders, banner: Schema.String })
  const Pay = Transition.make({
    state: State,
    input: Schema.Struct({ key: OrderKey }),
    apply: ({ state, input }) => [
      Transition.patch(state.orders, input.key, () => ({ paid: true })),
    ],
  })
  const Bill = Transition.make({
    state: State,
    input: Schema.Struct({ key: OrderKey, cents: Schema.Int }),
    apply: ({ state, input }) => [
      Transition.patch(state.orders, input.key, () => ({ cents: input.cents })),
    ],
  })
  const Add = Transition.make({
    state: State,
    input: Schema.Struct({ order: Order }),
    apply: ({ state, input }) => [Transition.insert(state.orders, input.order)],
  })
  const Remove = Transition.make({
    state: State,
    input: Schema.Struct({ key: OrderKey }),
    apply: ({ state, input }) => [Transition.remove(state.orders, input.key)],
  })
  const machine = Machine.make({ state: State, transitions: { Pay, Bill, Add, Remove } })
  const p = Path.from(State)
  return {
    machine,
    Orders,
    derived: {
      total: { expr: Arr.sum(p.orders, o => Expr.when(o.paid, { then: o.cents, else: 0 })) },
      paid: { expr: Arr.count(p.orders, o => o.paid) },
    },
  }
}

/** The machines of the redacted rows: a memo the step stores, and a key it only reads. */
const ledger = () => {
  const Memo = Schema.Option(Schema.Redacted(Text.schema))
  const V1 = Schema.Struct({ bal: Schema.Int, tok: Memo })
  const V2 = Schema.Struct({ bal: Schema.Int, tok: Memo, tier: Schema.Int })
  // A journal replays a redacted input as absent, so each sits under an Option.
  const Input = Schema.Struct({ amount: Schema.Int, memo: Memo, key: Memo })
  const Deposit1 = Transition.make({
    state: V1,
    input: Input,
    apply: ({ state, input }) => [
      Transition.add(state.bal, input.amount),
      Transition.set(state.tok, input.memo),
    ],
  })
  const Deposit2 = Transition.make({
    state: V2,
    input: Input,
    apply: ({ state, input }) => [
      Transition.add(state.bal, input.amount),
      Transition.set(state.tok, input.memo),
    ],
  })
  // The key arrives as plain data in the second version: a redacted place into a plain target.
  const Leaky2 = Transition.make({
    state: V2,
    input: Schema.Struct({ amount: Schema.Int, memo: Memo, key: Schema.Unknown }),
    apply: ({ state, input }) => [
      Transition.add(state.bal, input.amount),
      Transition.set(state.tok, input.memo),
    ],
  })
  const Note = Transition.make({
    state: V1,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.add(state.bal, 0)],
  })
  const m1 = Machine.make({ state: V1, transitions: { Deposit: Deposit1, Note } })
  const upgrade = Migration.make({
    from: V1,
    to: V2,
    transform: ({ from }) =>
      Migration.carry(from, V2, {
        tier: Expr.when(Ord.gte(from.bal, 1_000), { then: 1, else: 0 }),
      }),
  })
  return { V1, V2, Deposit1, Deposit2, Leaky2, m1, upgrade }
}

describe('W12 item 69 phase 0b: the composition shapes', () => {
  it(`each crossing's readers agree with the reference or decline by name (seed ${seed}, ${draws} draws a row)`, async () => {
    const random = seeded(seed)
    const pick = <A>(pool: ReadonlyArray<A>): A => pool[Math.floor(random() * pool.length)]!
    const counts = shapeCounts(Object.values(rows))
    const found: Array<Found> = []
    const compare = (row: Row, reader: string, fixture: string, want: Outcome, got: Outcome) =>
      found.push({ row, reader, fixture, want, got })

    const drawers: ReadonlyArray<readonly [Row, () => Promise<void> | void]> = [
      [
        rows.compositeKeyObservedKept,
        () => {
          const { machine, Orders, derived } = ordersCase()
          const r = rows.compositeKeyObservedKept
          const order = () => ({
            tenant: pick(r.tenants),
            n: pick(r.numbers),
            paid: random() < 0.5,
            cents: pick(r.cents),
          })
          const start = Keyed.make(
            Orders,
            r.tenants.flatMap(tenant =>
              r.numbers.filter(() => random() < 0.6).map(n => ({ ...order(), tenant, n })),
            ),
          )
          const key = (): readonly [string, number] => [pick(r.tenants), pick(r.numbers)]
          const commands = [
            () => ({
              _tag: 'Sent' as const,
              arm: 'Pay' as const,
              input: { key: key() },
              supplied: {},
            }),
            () => ({
              _tag: 'Sent' as const,
              arm: 'Bill' as const,
              input: { key: key(), cents: pick(r.cents) },
              supplied: {},
            }),
            () => ({
              _tag: 'Sent' as const,
              arm: 'Add' as const,
              input: { order: order() },
              supplied: {},
            }),
            () => ({
              _tag: 'Sent' as const,
              arm: 'Remove' as const,
              input: { key: key() },
              supplied: {},
            }),
          ]
          let at = Visible.make(machine, { orders: start, banner: '' }, { derived })
          const sent: Array<unknown> = []
          for (let step = 0; step < 3; step++) {
            const command = pick(commands)()
            sent.push(command)
            const next = Visible.enqueue(at, { id: `i${step}`, command })
            if (Result.isFailure(next)) throw new Error(`enqueue refused ${show(command)}`)
            at = next.success
            for (const name of ['total', 'paid'] as const) {
              compare(
                rows.compositeKeyObservedKept,
                `Visible derived ${name}`,
                `${show(Keyed.toArray(start))} then ${show(sent)}`,
                referenceOutcome(derived[name].expr, at.state),
                value(at.derived[name]),
              )
            }
          }
        },
      ],

      [
        rows.redactedMigration,
        () => {
          const r = rows.redactedMigration
          const l = ledger()
          const leaky = random() < 0.5
          const m2 = Machine.make({
            state: l.V2,
            transitions: { Deposit: leaky ? l.Leaky2 : l.Deposit2 },
          })
          const m1 = Machine.make({ state: l.V1, transitions: { Deposit: l.Deposit1 } })
          // The keep is refused by name exactly where a redacted input flows into a plain place.
          const kept = caught(() => {
            const migrated = Migration.machine({
              from: m1,
              to: m2,
              state: l.upgrade,
              commands: ({ from, to }) => [Migration.keep(from.Deposit, to.Deposit)],
            })
            return value(Option.fromUndefinedOr(migrated.dispositions.get('Deposit')?._tag))
          })
          const leakRefusal = 'cannot flow redacted place "input.key" into plain target "key"'
          compare(
            rows.redactedMigration,
            'Migration.machine',
            leaky ? 'the key arrives as Schema.Unknown' : 'every redacted place stays redacted',
            leaky ? value(leakRefusal) : value(Option.some('Keep')),
            kept.kind === 'declined' && kept.why.includes(leakRefusal) ? value(leakRefusal) : kept,
          )
          // The state crosses: a redacted memo migrates to a V2 state holding the same memo.
          const memo = random() < 0.3 ? Option.none() : Option.some(Redacted.make(pick(r.memos)))
          const from = { bal: Math.floor(random() * 2_000), tok: memo }
          const to = Migration.run(l.upgrade, from)
          compare(
            rows.redactedMigration,
            'Migration.run',
            show(from),
            value({ bal: from.bal, tok: memo, tier: from.bal >= 1_000 ? 1 : 0 }),
            Result.match(to, {
              onSuccess: next =>
                Schema.is(l.V2)(next) ? value(next) : refused('not admitted by V2'),
              onFailure: why => refused(String(why)),
            }),
          )
        },
      ],

      [
        rows.redactedCheckpoint,
        async () => {
          const r = rows.redactedCheckpoint
          const l = ledger()
          const stream = Journal.stream(`composition-${Math.floor(random() * 1e9)}`)
          const plan = Array.from({ length: 4 }, () =>
            pick(['deposit' as const, 'secret' as const, 'note' as const, 'checkpoint' as const]),
          )
          const report = await Effect.runPromise(
            Effect.gen(function* () {
              yield* Journal.open(stream, l.m1, { bal: 0, tok: Option.none() })
              for (const each of plan) {
                if (each === 'checkpoint') yield* Journal.checkpoint(stream, l.m1)
                else if (each === 'note')
                  yield* Journal.append(stream, l.m1, { _tag: 'Note', input: {} })
                else
                  yield* Journal.append(stream, l.m1, {
                    _tag: 'Deposit',
                    input: {
                      amount: pick(r.amounts),
                      memo:
                        each === 'secret'
                          ? Option.some(Redacted.make(pick(r.memos)))
                          : Option.none(),
                      key: Option.some(Redacted.make(pick(r.memos))),
                    },
                  })
              }
              return yield* Journal.verify(stream, l.m1, {
                budget: { steps: 50, evaluations: 500 },
              })
            }).pipe(Effect.provide(Journal.memoryStore)),
          )
          const runs = report.segments.map(segment => segment.verification.run._tag)
          compare(
            rows.redactedCheckpoint,
            'Journal.verify',
            show(plan),
            value({ boundaryFailures: [], runs: runs.map(() => 'replayed'), leaks: false }),
            value({
              boundaryFailures: report.boundaryFailures,
              runs: runs.map(tag => (tag === 'Agreed' || tag === 'Partial' ? 'replayed' : tag)),
              leaks: r.memos.some(memo => JSON.stringify(report).includes(memo)),
            }),
          )
        },
      ],

      [
        rows.recordThroughCombinator,
        () => {
          const r = rows.recordThroughCombinator
          const Address = Schema.Struct({ city: Schema.String, zip: Schema.String })
          const S = Schema.Struct({
            same: Schema.NullOr(Schema.Boolean),
            ship: Address,
            bill: Schema.NullOr(Address),
            maybe: Schema.Option(Address),
          })
          const p = Path.from(S)
          const env = {
            same: pick([true, false, null]),
            ship: pick(r.addresses),
            bill: pick([null, ...r.addresses]),
            maybe: pick([Option.none(), ...r.addresses.map(each => Option.some(each))]),
          }
          // A term that cannot be defined is the defect Build 2 met; item 67's law reads the rest.
          const term = caught(() => {
            // A literal can borrow the other arm's Schema even if the choice drops its own.
            const fallback = Rec.make(Address, { city: 'Austin', zip: p.ship.zip })
            const chosen = pick([
              () =>
                pipe(
                  Expr.when(p.same, { then: p.ship, else: Opt.getOrElse(p.bill, p.ship) }),
                  Rec.with({ zip: 'Z' }),
                ),
              () => pipe(Opt.getOrElse(p.maybe, p.ship), Rec.with({ city: 'GB' })),
              () => pipe(Opt.getOrElse(p.bill, fallback), Rec.with({ zip: 'MX' })),
              () =>
                pipe(
                  Opt.map(p.bill, b => Rec.with(b, { city: 'Boston' })),
                  Rec.with({ zip: 'FR' }),
                ),
              () =>
                pipe(
                  Expr.when(p.same, { then: fallback, else: p.ship }),
                  Rec.with({ city: 'Denver' }),
                ),
            ])()
            for (const each of disagreementsOf(
              lawCase({
                family: 'recordThroughCombinator',
                schema: S,
                expr: chosen,
                env,
                known: [{}, { same: env.same }, env],
              }),
              `seed ${seed}`,
            )) {
              // The law has shrunk and printed both answers; they disagree, so carry them as printed.
              compare(
                rows.recordThroughCombinator,
                each.reader,
                `${each.term} @ ${each.env}`,
                value(each.want),
                value(each.got),
              )
            }
            return referenceOutcome(chosen, env)
          })
          compare(
            rows.recordThroughCombinator,
            'definition',
            show(env),
            value('defined'),
            term.kind === 'declined' ? refused(term.why) : value('defined'),
          )
        },
      ],

      [
        rows.effectDataInStep,
        () => {
          const r = rows.effectDataInStep
          const S = Schema.Struct({
            at: Schema.DateTimeUtc,
            last: Schema.Option(Schema.DateTimeUtc),
            amount: Schema.BigDecimal,
            n: Schema.Int,
          })
          const Tick = Transition.make({
            state: S,
            input: Schema.Struct({ at: Schema.DateTimeUtc, amount: Schema.BigDecimal }),
            apply: ({ state, input }) => [
              Transition.set(state.last, state.at),
              Transition.set(state.at, input.at),
              Transition.set(state.amount, input.amount),
              Transition.add(state.n, 1),
            ],
          })
          const Count = Transition.make({
            state: S,
            input: Schema.Struct({}),
            apply: ({ state }) => [Transition.add(state.n, 1)],
          })
          const machine = Machine.make({ state: S, transitions: { Tick, Count } })
          const state = {
            at: pick(r.times),
            last: pick([Option.none(), Option.some(pick(r.times))]),
            amount: pick(r.amounts),
            n: 0,
          }
          const input = { at: pick(r.times), amount: pick(r.amounts) }
          const fixture = show({ state, input })
          const tick = random() < 0.7
          const want = tick
            ? stepOutcome(Transition.run(Tick, state, input))
            : stepOutcome(Transition.run(Count, state, {}))
          // The reference's state must be one the Schema admits, with its Effect values intact.
          compare(
            rows.effectDataInStep,
            'Schema.is of the reference',
            fixture,
            value(true),
            want.kind === 'value' ? value(Schema.is(S)(want.value)) : want,
          )
          compare(
            rows.effectDataInStep,
            'Transition.step',
            fixture,
            want,
            stateOf(() =>
              tick ? Transition.step(Tick, state, input) : Transition.step(Count, state, {}),
            ),
          )
          compare(
            rows.effectDataInStep,
            'Machine.stepObserved',
            fixture,
            want,
            observedOf(() =>
              tick
                ? Machine.stepObserved(Tick, state, input)
                : Machine.stepObserved(Count, state, {}),
            ),
          )
          compare(
            rows.effectDataInStep,
            'Compile.machine',
            fixture,
            want,
            compiledStep(() =>
              Compile.machine(machine)(
                state,
                tick ? { _tag: 'Tick', input } : { _tag: 'Count', input: {} },
              ),
            ),
          )
        },
      ],

      [
        rows.refinedRootSchema,
        () => {
          const r = rows.refinedRootSchema
          const S = Schema.Struct({ lo: Schema.Int, hi: Schema.Int, note: Schema.String }).pipe(
            Expr.refine($ => Num.lte($.lo, $.hi)),
          )
          // One input for every arm, so the arms are one type and any two can be paired.
          const Input = Schema.Struct({ note: Schema.String })
          const arms = {
            Note: Transition.make({
              state: S,
              input: Input,
              apply: ({ state, input }) => [Transition.set(state.note, input.note)],
            }),
            Raise: Transition.make({
              state: S,
              input: Input,
              apply: ({ state }) => [Transition.add(state.hi, 1)],
            }),
            Lower: Transition.make({
              state: S,
              input: Input,
              apply: ({ state }) => [Transition.add(state.lo, -1)],
            }),
          }
          const machine = Machine.make({ state: S, transitions: arms })
          const state: typeof S.Type = pick(r.states)
          const input = { note: 'y' }
          const names = ['Note', 'Raise', 'Lower'] as const
          // Two different arms: an arm paired with itself is a different question.
          const a = pick(names)
          const b = pick(names.filter(name => name !== a))
          const run = (name: (typeof names)[number], from: typeof S.Type) =>
            Transition.run(arms[name], from, input)
          compare(
            rows.refinedRootSchema,
            'Transition.step',
            show({ state, arm: a }),
            stepOutcome(run(a, state)),
            stateOf(() => Transition.step(arms[a], state, input)),
          )
          compare(
            rows.refinedRootSchema,
            'Compile.machine',
            show({ state, arm: a }),
            stepOutcome(run(a, state)),
            compiledStep(() => Compile.machine(machine)(state, { _tag: a, input })),
          )
          // A True from `commutes` says both orders leave one state and refuse the same steps.
          const both = (first: typeof a, second: typeof a): Outcome =>
            Result.match(run(first, state), {
              onSuccess: mid => stepOutcome(run(second, mid)),
              onFailure: ({ why }) => refused(why._tag),
            })
          compare(
            rows.refinedRootSchema,
            'Pairs.commutes',
            show({ state, a, b }),
            both(a, b),
            caught(() =>
              Verdict.match(Pairs.commutes(arms[a], arms[b]), {
                True: () => both(b, a),
                False: () => declined('False: the arms do not commute'),
                Unknown: ({ reason }) => declined(reason),
              }),
            ),
          )
        },
      ],

      [
        rows.compositeKeyEach,
        () => {
          const r = rows.compositeKeyEach
          const Row = Schema.Struct({ id: Text.wellFormed, part: Schema.Int, count: Schema.Int })
          const Child = Machine.make({
            state: Row,
            transitions: {
              Bump: Transition.make({
                state: Row,
                input: Schema.Struct({}),
                apply: ({ state }) => [Transition.add(state.count, 1)],
              }),
            },
          })
          const composite = Arr.keyed(
            Row,
            Key.by(row => [row.id, row.part]),
          )
          const single = Arr.keyed(Row, row => row.id)
          const Composite = Schema.Struct({ rows: composite })
          const Single = Schema.Struct({ rows: single })
          // A composite key is refused by name, whichever way the list is handed over.
          const structured = 'uses a structured Key.by key'
          for (const [form, attempt] of [
            // The Path form's type refuses a composite key; the call shows its runtime does too.
            // @ts-expect-error a structured key is no one-field key
            ['by Path', () => Machine.each(Path.from(Composite).rows, Child)],
            ['by Schema', () => Machine.each(composite, Child)],
          ] as const) {
            const got = caught(() => {
              attempt()
              return value('accepted')
            })
            compare(
              rows.compositeKeyEach,
              `Machine.each ${form}`,
              'a list keyed by Key.by(row => [row.id, row.part])',
              value(structured),
              got.kind === 'declined' && got.why.includes(structured) ? value(structured) : got,
            )
          }
          // A one-field key lifts the child's step to the row the key names.
          const ids = r.ids.filter(() => random() < 0.7)
          const start = {
            rows: Keyed.make(
              single,
              ids.map(id => ({ id, part: 0, count: pick(r.counts) })),
            ),
          }
          const id = pick(r.ids)
          const lifted = Machine.each(Path.from(Single).rows, Child)
          const reference = Transition.make({
            state: Single,
            input: Schema.Struct({ id: Text.wellFormed }),
            apply: ({ state, input }) => [
              Transition.patch(state.rows, input.id, row => ({ count: Num.add(row.count, 1) })),
            ],
          })
          compare(
            rows.compositeKeyEach,
            'Machine.each by Path, one-field key',
            show({ rows: Keyed.toArray(start.rows), id }),
            // A step on a row the list does not hold is refused at the lifted guard.
            ids.includes(id)
              ? stepOutcome(Transition.run(reference, start, { id }))
              : refused('Guard'),
            stateOf(() => Transition.step(lifted.transitions.Bump, start, { id })),
          )
        },
      ],
    ]

    for (const [row, draw] of drawers) {
      for (let at = 0; at < draws; at++) {
        await draw()
        counts.drew(row)
      }
    }
    expect(counts.missing()).toEqual([])
    const expected = (each: Found) =>
      each.got.kind === 'declined' &&
      declines.some(
        d =>
          d.row === each.row &&
          d.reader === each.reader &&
          each.got.kind === 'declined' &&
          d.why.test(each.got.why),
      )
    // A decline is a disagreement unless the `declines` list expects it.
    const disagreements = found.filter(each =>
      each.got.kind === 'declined' ? !expected(each) : !agrees(each.want, each.got),
    )
    const isKnown = (each: Found) => known.some(k => k.row === each.row && k.reader === each.reader)
    expect(disagreements.filter(each => !isKnown(each)).map(printed)).toEqual([])
    expect(
      known.filter(
        k => !disagreements.some(each => each.row === k.row && each.reader === k.reader),
      ),
    ).toEqual([])
    expect(
      declines.filter(
        d => !found.some(each => each.row === d.row && each.reader === d.reader && expected(each)),
      ),
    ).toEqual([])
  }, 120_000)
})
