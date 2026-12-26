/**
 * Row 238 part C's probe (W12 item 61 (f)): four laws MetaKit holds, each
 * "a map between two states commutes with a step on each side", written
 * through the one function of `support/square.ts`, each with a case that
 * keeps the law and one that breaks it.
 */
import { Effect, Match, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Num, Ord, Path, Rec, Transition } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Change from '@doeixd/metakit/change'
import { valuesForSchema } from '@doeixd/metakit/conformance'
import * as History from '@doeixd/metakit/history'
import * as Kept from '@doeixd/metakit/kept'
import * as Machine from '@doeixd/metakit/machine'
import * as Migration from '@doeixd/metakit/migration'
import { Pass } from '@doeixd/metakit/pass'
import { Law } from '@doeixd/metakit/pass/laws'
import { commutes, mapOutcome, outcomeOf, type Outcome } from './support/square.js'

const Small = Schema.Int.check(Schema.isBetween({ minimum: -50, maximum: 50 }))

describe('a migration: migrating then stepping the new machine is stepping the old one then migrating', () => {
  const S1 = Schema.Struct({ count: Small })
  const S2 = Schema.Struct({ total: Small })
  const Delta = Schema.Struct({ delta: Small })
  const Amount = Schema.Struct({ amount: Small })
  const M1 = Machine.make({
    state: S1,
    transitions: {
      Inc: Transition.make({
        state: S1,
        input: Delta,
        apply: ({ state, input }) => [
          Transition.set(state.count, Num.add(state.count, input.delta)),
        ],
      }),
    },
  })
  const M2 = Machine.make({
    state: S2,
    transitions: {
      Add: Transition.make({
        state: S2,
        input: Amount,
        apply: ({ state, input }) => [
          Transition.set(state.total, Num.add(state.total, input.amount)),
        ],
      }),
    },
  })
  const state = Migration.make({
    from: S1,
    to: S2,
    transform: ({ from }) => Rec.make(S2, { total: from.count }),
  })
  /** A machine migration whose one arm upcasts `delta` to `amount` by `scale`, and claims to commute. */
  const migrationScaling = (scale: number) =>
    Migration.machine({
      from: M1,
      to: M2,
      state,
      commands: ({ from, to }) => [
        Migration.upcast(from.Inc, to.Add, {
          input: ({ input }) => Rec.make(Amount, { amount: Num.mul(input.delta, scale) }),
          commutes: true,
        }),
      ],
    })
  const cases = valuesForSchema(S1, { seed: 7, count: 16 }).values.flatMap(s =>
    valuesForSchema(Delta, { seed: 11, count: 8 }).values.map(m => [s, m] as const),
  )
  const square = (mm: ReturnType<typeof migrationScaling>) =>
    commutes({
      cases,
      top: (s: typeof S1.Type) => Migration.run(state, s),
      translate: (s, m: typeof Delta.Type) =>
        Result.map(
          History.upcastCommand(mm, s, { _tag: 'Sent', arm: 'Inc', input: m, supplied: {} }),
          sent => sent.input as typeof Amount.Type,
        ),
      stepB: (s, m) =>
        outcomeOf(Result.map(Machine.dispatch(M1, s, { _tag: 'Inc', input: m }), r => r.state)),
      bottom: (o: Outcome<typeof S1.Type>) => mapOutcome(o, s => Migration.run(state, s)),
      stepA: (s2, n) =>
        outcomeOf(Result.map(Machine.dispatch(M2, s2, { _tag: 'Add', input: n }), r => r.state)),
    })

  it('holds for an upcast that keeps the amount', () => {
    const checked = square(migrationScaling(1))
    expect(Result.isSuccess(checked) && checked.success.checked).toBe(cases.length)
  })

  it('breaks for an upcast that doubles it, which Migration.machine accepts with commutes: true', () => {
    expect(Result.isFailure(square(migrationScaling(2)))).toBe(true)
  })
})

describe('a change plan: evaluating the derived value then following the plan is stepping then evaluating', () => {
  const State = Schema.Struct({ a: Small, b: Small, note: Small })
  type State = typeof State.Type
  const Amount = Schema.Struct({
    amount: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 9 })),
  })
  const $ = Path.from(State)
  const sum = Num.add($.a, $.b)
  const Add = Transition.make({
    state: State,
    input: Amount,
    apply: ({ state, input }) => [Transition.set(state.a, Num.add(state.a, input.amount))],
  })
  // Writes nothing `sum` reads, so its plan keeps the value.
  const Note = Transition.make({
    state: State,
    input: Amount,
    apply: ({ state, input }) => [Transition.set(state.note, input.amount)],
  })
  const planOf = (transition: typeof Add) =>
    Effect.runSync(
      Change.plan(transition, sum, { facts: Abstract.facts({ state: State, input: Amount }) }),
    )
  const cases = valuesForSchema(State, { seed: 3, count: 16 }).values.flatMap(s =>
    valuesForSchema(Amount, { seed: 5, count: 6 }).values.map(m => [s, m] as const),
  )
  // A refused step leaves the state, and a runtime follows a plan only after a step that committed.
  const stepped = (s: State, m: typeof Amount.Type) =>
    Result.map(Transition.step(Add, s, m), r => r.state)
  const square = (plan: Change.Plan<number | null>) =>
    commutes({
      cases,
      top: (s: State) => Result.succeed(Expr.eval(sum, s)),
      translate: (s, m: typeof Amount.Type) => Result.succeed({ s, m, after: stepped(s, m) }),
      stepB: (s, m) => Result.getOrElse(stepped(s, m), () => s),
      bottom: (after: State) => Expr.eval(sum, after),
      stepA: (held, { s, m, after }) =>
        Result.match(after, {
          onFailure: () => held,
          onSuccess: committed =>
            Change.next(plan, {
              held,
              before: { state: s, input: m, supplied: {} },
              evaluate: () => Expr.eval(sum, committed),
            }),
        }),
    })

  it("holds for the step's own plan", () => {
    const plan = planOf(Add)
    expect(Change.Plan.$is('Update')(plan)).toBe(true)
    expect(square(plan)).toEqual(Result.succeed({ checked: cases.length, declined: 0 }))
  })

  it("breaks for another step's plan, which keeps the value", () => {
    const keeps = planOf(Note)
    expect(Change.Plan.$is('Keep')(keeps)).toBe(true)
    expect(Result.isFailure(square(keeps))).toBe(true)
  })
})

describe('Law.runs: lowering then running is running the reference', () => {
  const lower = (scale: number) =>
    Pass.sync({
      id: 'probe.scale',
      version: 1,
      kind: 'lower',
      run: (n: number) => Result.succeed({ times: n * scale }),
    })
  const reference = (n: number, env: number) => n * 2 + env
  const execute = (tree: { readonly times: number }, env: number) => tree.times + env
  const inputs = [0, 1, 3, -4]
  const envs = [0, 5, -2]
  const viaLaw = (pass: ReturnType<typeof lower>) =>
    Law.runs({ pass, cases: inputs.map(input => ({ input, envs })), reference, execute })
  const viaSquare = (pass: ReturnType<typeof lower>) =>
    commutes({
      cases: inputs.flatMap(input => envs.map(env => [input, env] as const)),
      top: pass.run,
      translate: (_, env: number) => Result.succeed(env),
      stepB: reference,
      bottom: (answer: number) => answer,
      stepA: execute,
    })

  it('agrees with Law.runs on a lowering that keeps the law and one that breaks it', () => {
    for (const scale of [2, 3]) {
      expect(Result.isSuccess(viaSquare(lower(scale)))).toBe(Result.isSuccess(viaLaw(lower(scale))))
    }
    expect(Result.isSuccess(viaSquare(lower(2)))).toBe(true)
    expect(Result.isFailure(viaSquare(lower(3)))).toBe(true)
  })
})

describe('a kept collection: its change applied to its output is the output evaluated afresh', () => {
  const Row = Schema.Struct({ id: Schema.String, n: Small })
  type Row = typeof Row.Type
  const Rows = Schema.Array(Row)
  type Entries = ReadonlyArray<readonly [unknown, Row]>
  const op = Kept.filter(Row, $ => Ord.gt($.n, 0))
  const entriesOf = (rows: ReadonlyArray<Row>): Entries => rows.map(r => [r.id, r] as const)
  const drawn = valuesForSchema(Rows, { seed: 9, count: 40, size: 6 }).values.map(rows =>
    rows.map((r, i) => ({ ...r, id: `r${i}` })),
  )
  /** Each commit of a trace from the state kept so far: the rows before, the kept state, the rows after. */
  const cases = drawn.slice(1).map((after, i) => {
    const before = drawn[i]!
    return [{ before, state: Kept.initOperator(Rows, op, entriesOf(before)) }, after] as const
  })
  const outputRows = (
    outcome: Kept.KeptOutcome<ReadonlyArray<readonly [unknown, Row]>>,
  ): Result.Result<ReadonlyArray<Row>, string> =>
    Match.valueTags(outcome, {
      Value: ({ value }) => Result.succeed(value.map(([, row]) => row)),
      Refused: () => Result.fail('refused'),
      Incomplete: () => Result.fail('incomplete'),
    })
  const outputRowsOf = (table: { readonly toArray: () => ReadonlyArray<Row> }) =>
    Result.succeed(table.toArray())
  type Deltas = ReadonlyArray<Kept.RowDelta<Row, unknown>>
  const square = (change: (deltas: Deltas) => Deltas) =>
    commutes({
      cases,
      top: ({ state }) => outputRows(Kept.operatorEntries(state)),
      translate: ({ before, state }, after: ReadonlyArray<Row>) =>
        Result.succeed(
          change(
            Kept.stepOperator(
              state,
              Kept.diffTables(
                Kept.tableFromEntries('id', entriesOf(before)),
                Kept.tableFromEntries('id', entriesOf(after)),
              ),
            ).deltas,
          ),
        ),
      stepB: (_, after) => after,
      bottom: after => outputRows(Kept.evaluateOperator(Rows, op, entriesOf(after))),
      stepA: (output: ReadonlyArray<Row>, deltas: Deltas) =>
        outputRowsOf(Kept.applyDeltas(Kept.tableFromEntries('id', entriesOf(output)), deltas)),
    })

  it('holds for the change the operator gives', () => {
    const checked = square(deltas => deltas)
    expect(Result.isSuccess(checked) && checked.success.checked).toBeGreaterThan(30)
  })

  it('breaks where the last row change is dropped', () => {
    expect(Result.isFailure(square(deltas => deltas.slice(0, -1)))).toBe(true)
  })
})
