import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Path, Transition } from '@doeixd/metakit'
import * as Journal from '@doeixd/metakit/journal'
import * as Machine from '@doeixd/metakit/machine'
import { NothingStood } from '../src/placeBefore.js'
import { holdPlanOf } from '../src/writeHoldsOf.js'

const Bare = Schema.NullOr(Schema.Int)
const Wrapped = Schema.NullOr(Schema.Option(Schema.Int))
const bare = Schema.Record(Schema.TemplateLiteral(['n_', Schema.String]), Bare)
const wrapped = Schema.Record(Schema.TemplateLiteral([Schema.String, '_a']), Wrapped)

describe.each([
  { name: 'bare first', held: Schema.StructWithRest(Schema.Struct({}), [bare, wrapped]) },
  { name: 'wrapped first', held: Schema.StructWithRest(Schema.Struct({}), [wrapped, bare]) },
])('overlapping nullable declarations, $name', ({ held }) => {
  const State = Schema.Struct({ n: Schema.Int, held })
  const start = { n: 0, held: { n_only: 3, o_a: Option.some(4) } }
  const expected = { n: 0, held: { ...start.held, n_a: null } }
  const put = Transition.make({
    state: State,
    input: State,
    apply: ({ state, input }) => [Transition.set(state.held, input.held)],
  })
  const check = (state: typeof State.Type) => {
    expect(Schema.is(State)(state)).toBe(true)
    expect(state).toEqual(expected)
    expect(Object.hasOwn(state.held, 'n_a')).toBe(true)
    expect(state.held.n_a).toBeNull()
  }

  it('accepts null alone at the intersection', () => {
    expect(Schema.is(State)(expected)).toBe(true)
    for (const value of [1, Option.none(), Option.some(1)])
      expect(Schema.is(held)({ n_a: value })).toBe(false)
  })

  it('writes the whole record', () => {
    check(Result.getOrThrow(Transition.step(put, start, expected)).state)
  })

  it('holds a direct null and leaves an omitted key omitted', () => {
    const plan = Option.getOrThrow(holdPlanOf(State.ast, ['held', 'n_a']))
    expect(plan.hold(null, NothingStood)).toBeNull()
    // No single declaration describes this read. The write only needs the storage position.
    expect(() => Path.forSchema(held).n_a).toThrow(
      'cannot resolve "n_a" through overlapping field and record declarations',
    )
    const entry = Path.of<typeof held.Type>().n_a!
    const clear = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(Path.compose(state.held, entry), null)],
    })
    check(Result.getOrThrow(Transition.step(clear, expected, {})).state)
    const untouched = Result.getOrThrow(Transition.step(clear, start, {})).state
    expect(untouched).toBe(start)
    expect(Object.hasOwn(untouched.held, 'n_a')).toBe(false)
  })

  it('preserves the common null while a neighboring key still holds None', () => {
    const plan = Option.getOrThrow(holdPlanOf(held.ast, []))
    expect(plan.hold({ n_a: null, o_a: null }, NothingStood)).toEqual({
      n_a: null,
      o_a: Option.none(),
    })
  })

  it('replays the insertion and a later write elsewhere', async () => {
    const count = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.n, 0)],
    })
    const machine = Machine.make({ state: State, transitions: { Put: put, Count: count } })
    const stream = Journal.stream('overlap')
    const replayed = await Effect.runPromise(
      Effect.gen(function* () {
        yield* Journal.open(stream, machine, { ...start, n: 1 })
        yield* Journal.append(stream, machine, { _tag: 'Put', input: expected })
        yield* Journal.append(stream, machine, { _tag: 'Count', input: {} })
        return yield* Journal.replay(stream, { schema: State })
      }).pipe(Effect.provide(Journal.memoryStore)),
    )
    check(replayed.state)
  })
})

it('keeps __proto__ as an own entry under both declarations', () => {
  const held = Schema.StructWithRest(Schema.Struct({}), [
    Schema.Record(Schema.TemplateLiteral(['__', Schema.String]), Bare),
    Schema.Record(Schema.TemplateLiteral([Schema.String, '__']), Wrapped),
  ])
  // A second key needs conversion, forcing the writer to copy the record.
  const value = { ['__proto__']: null, other__: null }
  expect(Schema.is(held)(value)).toBe(true)
  const plan = Option.getOrThrow(holdPlanOf(held.ast, []))
  const stored = plan.hold(value, NothingStood)
  expect(stored).not.toBe(value)
  expect(Object.getOwnPropertyDescriptor(stored, 'other__')?.value).toEqual(Option.none())
  expect(Object.getOwnPropertyDescriptor(stored, '__proto__')).toMatchObject({
    value: null,
    enumerable: true,
  })
  expect(Schema.is(held)(stored)).toBe(true)
})
