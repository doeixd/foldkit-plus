/**
 * A machine's Schema is kept by every step of every arm, whatever Schema the
 * arm brings (#873): an arm made over a wider state is admitted by
 * `Machine.make`'s type (an arm's state is read contravariantly), and its own
 * Schema alone would let a step write a value the machine's Schema rejects.
 * `pnpm mutate packages/metakit/test/machine-owner.mutations.ts`.
 */
import { DatabaseSync } from 'node:sqlite'
import { Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Expr, Ord, Path, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'
import * as Sql from '@doeixd/metakit/sql'

const Wide = Schema.Struct({ id: Schema.String, a: Schema.Int })
const Narrow = Schema.Struct({ id: Schema.String, a: Schema.Literal(1) })
const NoInput = Schema.Struct({})

const SetTo = (n: number) =>
  Transition.make({
    state: Wide,
    input: NoInput,
    apply: ({ state }) => [Transition.set(state.a, n)],
  })

const M = Machine.make({ state: Narrow, transitions: { SetFive: SetTo(5), SetOne: SetTo(1) } })
const start = { id: 'x', a: 1 as const }
const refusedAtA = {
  _tag: 'Invalid',
  origin: { _tag: 'Write', target: ['a'] },
  at: [{ _tag: 'Field', name: 'a' }],
}

describe("a machine's Schema owns every arm's step (#873)", () => {
  it('Machine.dispatch refuses the write the arm Schema admits and the machine Schema does not', () => {
    const stepped = Machine.dispatch(M, start, { _tag: 'SetFive', input: {} })
    expect(Result.isFailure(stepped) && stepped.failure.why).toEqual(refusedAtA)
    expect(
      Result.getOrThrow(Machine.dispatch(M, start, { _tag: 'SetOne', input: {} })).state,
    ).toEqual(start)
  })

  it('Machine.update keeps the state it was given', () => {
    expect(Machine.update(M, start, { _tag: 'SetFive', input: {} })[0]).toBe(start)
  })

  it('the arm on the machine keeps its own Schema as well', () => {
    const Even = Schema.Struct({ id: Schema.String, a: Schema.Int.check(Schema.isMultipleOf(2)) })
    const SetThree = Transition.make({
      state: Even,
      input: NoInput,
      apply: ({ state }) => [Transition.set(state.a, 3)],
    })
    const Loose = Machine.make({ state: Wide, transitions: { SetThree } })
    const stepped = Machine.dispatch(Loose, { id: 'x', a: 2 }, { _tag: 'SetThree', input: {} })
    expect(Result.isFailure(stepped) && stepped.failure.why._tag).toBe('Invalid')
  })

  it('Compile.machine refuses as the machine does', () => {
    const compiled = Compile.machine(M)
    const five = compiled(start, { _tag: 'SetFive', input: {} })
    expect(five.ok ? five.state : five.why).toEqual(refusedAtA)
    const one = compiled(start, { _tag: 'SetOne', input: {} })
    expect(one.ok ? one.state : one.why).toEqual(start)
  })

  it("a Machine.lift child's arm keeps the child machine's Schema at its place, under a wider parent place", () => {
    const Outer = Schema.Struct({ one: Wide })
    const Child = Machine.make({ state: Narrow, transitions: { SetFive: SetTo(5) } })
    const Parent = Machine.make({
      state: Outer,
      transitions: Machine.lift(Path.from(Outer).one, Child).transitions,
    })
    const stepped = Machine.dispatch(Parent, { one: start }, { _tag: 'SetFive', input: {} })
    expect(Result.isFailure(stepped) && stepped.failure.why).toEqual({
      _tag: 'Invalid',
      origin: { _tag: 'Write', target: ['one', 'a'] },
      at: [
        { _tag: 'Field', name: 'one' },
        { _tag: 'Field', name: 'a' },
      ],
    })
  })

  it("a Machine.states child's arm keeps the child machine's Schema at its place", () => {
    const Child = Machine.make({ state: Narrow, transitions: { SetFive: SetTo(5) } })
    const Parent = Machine.make({
      states: Machine.states({ On: { child: Child } }),
      transitions: () => ({}),
    })
    const on = Parent.states.On({ child: start })
    const stepped = Machine.dispatch(Parent, on, { _tag: 'SetFive', input: {} })
    expect(Result.isFailure(stepped) && stepped.failure.why._tag).toBe('Invalid')
  })

  it('a Machine.phases arm over a wider state is refused by the machine Schema', () => {
    const Idle = Schema.Struct({ kind: Schema.Literal('idle') })
    const State = (count: Schema.Codec<number, number, never, never>) =>
      Schema.Struct({
        status: Schema.Union([Idle, Schema.Struct({ kind: Schema.Literal('active'), count })]),
      })
    const WideState = State(Schema.Int)
    const NarrowState = State(Schema.Literal(1))
    const { phase, from } = Machine.phases(WideState, state => state.status)
    const Start = (count: number) => from(phase.idle).to(phase.active, () => ({ with: { count } }))
    const Phased = Machine.make({
      state: NarrowState,
      transitions: { StartFive: Start(5), StartOne: Start(1) },
    })
    const idle = { status: { kind: 'idle' as const } }
    const five = Machine.dispatch(Phased, idle, { _tag: 'StartFive', input: {} })
    expect(Result.isFailure(five) && five.failure.why._tag).toBe('Invalid')
    const one = Machine.dispatch(Phased, idle, { _tag: 'StartOne', input: {} })
    expect(Result.getOrThrow(one).state).toEqual({ status: { kind: 'active', count: 1 } })
  })

  it("a Machine.each child's arm keeps the row Schema of the list it is lifted over", () => {
    const Rows = Arr.keyed(Narrow, row => row.id)
    const Outer = Schema.Struct({ items: Rows })
    const Child = Machine.make({ state: Narrow, transitions: { SetFive: SetTo(5) } })
    const Parent = Machine.make({
      state: Outer,
      transitions: Machine.each(Path.from(Outer).items, Child).transitions,
    })
    const outer = { items: Keyed.make(Rows, [start]) }
    const stepped = Machine.dispatch(Parent, outer, { _tag: 'SetFive', input: { id: 'x' } })
    expect(Result.isFailure(stepped) && stepped.failure.why._tag).toBe('Invalid')
  })
})

describe("a Machine.each child's Schema holds at the row it steps (#876)", () => {
  const WideRows = Arr.keyed(Wide, row => row.id)
  const Outer = Schema.Struct({ items: WideRows })
  const Child = Machine.make({
    state: Narrow,
    transitions: { SetFive: SetTo(5), SetOne: SetTo(1) },
  })
  const ByPath = Machine.make({
    state: Outer,
    transitions: Machine.each(Path.from(Outer).items, Child).transitions,
  })
  const BySchema = Machine.make({
    states: Machine.states({ Open: { items: Machine.each(WideRows, Child) } }),
    transitions: () => ({}),
  })
  // Row `y` holds what the parent's rows admit and the child's Schema does not.
  const rows = [start, { id: 'y', a: 3 }]
  const refusedAt = (place: ReadonlyArray<unknown>, key: string) => ({
    _tag: 'Invalid',
    origin: { _tag: 'Write', target: ['items'] },
    at: [
      ...place,
      { _tag: 'Field', name: 'items' },
      { _tag: 'Key', key },
      { _tag: 'Field', name: 'a' },
    ],
  })
  const startRefusedAt = (key: string) => ({
    _tag: 'State',
    at: [
      { _tag: 'Field', name: 'items' },
      { _tag: 'Key', key },
      { _tag: 'Field', name: 'a' },
    ],
  })
  const itemsOf = (state: typeof Outer.Type) => Keyed.toArray(state.items)

  it('Machine.dispatch over a Path refuses the row the child Schema rejects, and checks no other row', () => {
    const outer = { items: Keyed.make(WideRows, rows) }
    const five = Machine.dispatch(ByPath, outer, { _tag: 'SetFive', input: { id: 'x' } })
    expect(Result.isFailure(five) && five.failure.why).toEqual(refusedAt([], 'x'))
    const fiveOnY = Machine.dispatch(ByPath, outer, { _tag: 'SetFive', input: { id: 'y' } })
    // Row `y` is out of the child's Schema before the step: the start's fault (row 291).
    expect(Result.isFailure(fiveOnY) && fiveOnY.failure.why).toEqual(startRefusedAt('y'))
    // A step on `x` does not read row `y`.
    const one = Machine.dispatch(ByPath, outer, { _tag: 'SetOne', input: { id: 'x' } })
    expect(itemsOf(Result.getOrThrow(one).state)).toEqual(rows)
    // A child is not stepped from a row outside its Schema, so none is "repaired" by a step.
    const oneOnY = Machine.dispatch(ByPath, outer, { _tag: 'SetOne', input: { id: 'y' } })
    expect(Result.isFailure(oneOnY) && oneOnY.failure.why).toEqual(startRefusedAt('y'))
  })

  it("checks the child's Schema on the row the step changed, never on every row", () => {
    let checked = 0
    const Counted = Schema.Struct({
      id: Schema.String,
      a: Schema.Int.check(Schema.makeFilter(() => (checked++, true))),
    })
    const Counting = Machine.make({ state: Counted, transitions: { SetOne: SetTo(1) } })
    const Parent = Machine.make({
      state: Outer,
      transitions: Machine.each(Path.from(Outer).items, Counting).transitions,
    })
    const many = Array.from({ length: 1_000 }, (_, i) => ({ id: `id${i}`, a: 2 }))
    const outer = { items: Keyed.make(WideRows, many) }
    checked = 0
    const one = Machine.dispatch(Parent, outer, { _tag: 'SetOne', input: { id: 'id500' } })
    expect(Result.isSuccess(one)).toBe(true)
    expect(checked).toBeGreaterThan(0)
    expect(checked).toBeLessThan(5)
  })

  it('Machine.update keeps the state it was given', () => {
    const outer = { items: Keyed.make(WideRows, rows) }
    expect(Machine.update(ByPath, outer, { _tag: 'SetFive', input: { id: 'x' } })[0]).toBe(outer)
  })

  it('Machine.stepObserved refuses as the step does', () => {
    const outer = { items: Keyed.make(WideRows, rows) }
    const five = Machine.stepObserved(ByPath.transitions.SetFive, outer, { id: 'x' })
    expect(Result.isFailure(five) && five.failure.why).toEqual(refusedAt([], 'x'))
  })

  it('a Machine.each over a list Schema, as a member of Machine.states, refuses at the row', () => {
    const open = BySchema.states.Open({ items: Keyed.make(WideRows, rows) })
    const five = Machine.dispatch(BySchema, open, { _tag: 'SetFive', input: { id: 'x' } })
    expect(Result.isFailure(five) && five.failure.why).toEqual(refusedAt([], 'x'))
    const one = Machine.dispatch(BySchema, open, { _tag: 'SetOne', input: { id: 'y' } })
    expect(Result.isFailure(one) && one.failure.why._tag).toBe('State')
  })

  it('Compile.machine of an each refuses as the machine does', () => {
    const compiled = Compile.machine(ByPath)
    const outer = { items: Keyed.make(WideRows, rows) }
    const five = compiled(outer, { _tag: 'SetFive', input: { id: 'x' } })
    expect(five.ok ? five.state : five.why).toEqual(refusedAt([], 'x'))
    const one = compiled(outer, { _tag: 'SetOne', input: { id: 'y' } })
    expect(one.ok ? one.state.items.toArray() : one.why).toEqual(startRefusedAt('y'))
  })

  it("a child write the each patch fold checks itself (a field under the row) keeps the child's Schema", () => {
    const WideIn = Schema.Struct({ id: Schema.String, inner: Schema.Struct({ a: Schema.Int }) })
    const NarrowIn = Schema.Struct({
      id: Schema.String,
      inner: Schema.Struct({ a: Schema.Literal(1) }),
    })
    const Rows = Arr.keyed(WideIn, row => row.id)
    const Nested = Schema.Struct({ items: Rows })
    const SetInner = (n: number) =>
      Transition.make({
        state: WideIn,
        input: NoInput,
        apply: ({ state }) => [Transition.set(state.inner.a, n)],
      })
    const InChild = Machine.make({
      state: NarrowIn,
      transitions: { SetFive: SetInner(5), SetOne: SetInner(1) },
    })
    const Parent = Machine.make({
      state: Nested,
      transitions: Machine.each(Path.from(Nested).items, InChild).transitions,
    })
    const outer = { items: Keyed.make(Rows, [{ id: 'x', inner: { a: 1 } }]) }
    const five = Machine.dispatch(Parent, outer, { _tag: 'SetFive', input: { id: 'x' } })
    expect(Result.isFailure(five) && five.failure.why).toEqual({
      _tag: 'Invalid',
      origin: { _tag: 'Write', target: ['items'] },
      at: [
        { _tag: 'Field', name: 'items' },
        { _tag: 'Key', key: 'x' },
        { _tag: 'Field', name: 'inner' },
        { _tag: 'Field', name: 'a' },
      ],
    })
    const one = Machine.dispatch(Parent, outer, { _tag: 'SetOne', input: { id: 'x' } })
    expect(Result.isSuccess(one)).toBe(true)
  })
})

describe("the SQL update keeps a machine's Schema beside the arm's own (#873 and Sql.toUpdate)", () => {
  const Id = Schema.String
  const Own = Schema.Struct({ id: Id, a: Schema.Int })
  const Fit = Schema.Struct({ id: Id, a: Schema.Literals([1, 2]) })
  const Rule = Own.pipe(Expr.refine($ => Ord.lte($.a, 2), { message: 'a is at most 2' }))
  const arm = (n: number) =>
    Transition.make({
      state: Own,
      input: NoInput,
      apply: ({ state }) => [Transition.set(state.a, n)],
    })
  // The machine's check is a column's own fit, or a rule over the written columns.
  const machines = [
    ['a column fit', Machine.make({ state: Fit, transitions: { Two: arm(2), Five: arm(5) } })],
    ['a rule', Machine.make({ state: Rule, transitions: { Two: arm(2), Five: arm(5) } })],
  ] as const

  it.each(machines)('writes what %s admits and leaves the row it rejects', (_name, machine) => {
    const db = new DatabaseSync(':memory:')
    try {
      const run = (arm: 'Two' | 'Five') => {
        db.exec('DROP TABLE IF EXISTS t; CREATE TABLE t (id TEXT PRIMARY KEY, a INTEGER NOT NULL)')
        db.exec("INSERT INTO t VALUES ('x', 1)")
        const sql = Sql.toUpdate('t', machine.transitions[arm], {}, { dialect: 'sqlite' })
        expect(Result.isSuccess(sql)).toBe(true)
        const { text, params } = Result.getOrThrow(sql)
        db.prepare(text).run(...(params as Array<string | number | null>))
        return (db.prepare('SELECT a FROM t').get() as { a: number }).a
      }
      expect(run('Two')).toBe(2)
      expect(run('Five')).toBe(1)
    } finally {
      db.close()
    }
  })
})
