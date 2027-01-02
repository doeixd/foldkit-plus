/**
 * What a step emits is a value a term holds, and a value a term holds is its
 * own reading. A log rests on it: an emitted record that its reading changes
 * was written before records were emitted so, and is refused by name.
 */
import { Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Arr, Eq, Expr, Path, Rec, Transition } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'
import { drawPlaces } from './support/drawnPlaces.js'
import { expectedLogical } from './support/logicalOracle.js'

it('a record a step emits reads as itself', { timeout: 120_000 }, () => {
  const found: Array<string> = []
  let asked = 0
  for (const { name, schema, place, values } of drawPlaces(20261228, 1500)) {
    // A log takes no `Unknown`, and two members of a union may read what one holds apart.
    if (name.includes('Unknown')) continue
    const State = Schema.Struct({ n: Schema.Int, x: schema })
    // A place no path is built to, and a value read apart, are refused by name: no record is emitted.
    const made = Result.try(() => {
      const step = Transition.make({
        state: State,
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.set(state.n, 1)],
        emits: ({ state }) => [Transition.emit('Told', { out: state.x })],
      })
      const { Told } = Machine.records(step).cases
      return { step, told: Told, out: Path.forSchema(Told).out }
    })
    if (Result.isFailure(made)) continue
    const { step, told, out } = made.success
    for (const x of values) {
      const want = expectedLogical(x, place)
      const ran = Transition.step(step, { n: 0, x }, {})
      if (!want.ok || Result.isFailure(ran)) continue
      const record = ran.success.emitted[0]!
      const read = Expr.evaluate(out, record)
      asked++
      try {
        expect(record.out).toStrictEqual(want.value)
        expect(Schema.is(told)(record)).toBe(true)
        expect(read).toStrictEqual(record.out)
      } catch {
        found.push(name)
      }
    }
  }
  expect(found.sort((a, b) => a.length - b.length).slice(0, 10)).toEqual([])
  expect(asked).toBeGreaterThan(3000)
})

class Spot extends Schema.Class<Spot>('Spot')({ x: Schema.Int, note: Schema.Option(Schema.Int) }) {}
const Pair = Schema.Tuple([Schema.Int, Schema.optionalKey(Schema.Option(Schema.Int))])

it.each([
  ['a class', Spot, new Spot({ x: 1, note: Option.some(2) }), { x: 1, note: 2 }],
  [
    'a list of a class',
    Schema.Array(Spot),
    [new Spot({ x: 1, note: Option.none() })],
    [{ x: 1, note: null }],
  ],
  ['a tuple with its last element', Pair, [1, Option.some(2)], [1, 2]],
  ['a tuple without its last element', Pair, [1], [1]],
] as const)(
  '%s is emitted as a term reads it',
  (_name, schema: Schema.Schema<unknown>, x, want) => {
    const State = Schema.Struct({ n: Schema.Int, x: schema })
    const step = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.n, 1)],
      emits: ({ state }) => [Transition.emit('Told', { out: state.x })],
    })
    const { Told } = Machine.records(step).cases
    const [record] = Result.getOrThrow(Transition.step(step, { n: 0, x }, {})).emitted
    expect(record).toStrictEqual({ _tag: 'Told', out: want })
    expect(Schema.is(Told)(record)).toBe(true)
    // The Schema takes no other form of the value: not the one the state holds, nor a null in place of an element left out.
    expect(Schema.is(Told)({ _tag: 'Told', out: [1, null, null] })).toBe(false)
    if (x !== want && !Array.isArray(x))
      expect(Schema.is(Told)({ _tag: 'Told', out: x })).toBe(false)
  },
)

it('a part of a list or of a record is emitted under the Schema of the part', () => {
  const Row = Schema.Struct({ id: Schema.Int, note: Schema.Option(Schema.Int) })
  const State = Schema.Struct({ rows: Schema.Array(Row), row: Row })
  const step = Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: () => [],
    emits: ({ state }) => [
      Transition.emit('Told', {
        first: Arr.at(state.rows, 0),
        ninth: Arr.at(state.rows, 9),
        note: Rec.get(
          Expr.when(Eq.is(state.row.id, 1), { then: state.row, else: state.row }),
          row => row.note,
        ),
      }),
    ],
  })
  const row = { id: 1, note: Option.some(5) }
  const { emitted } = Result.getOrThrow(Transition.step(step, { rows: [row], row }, {}))
  expect(emitted).toStrictEqual([{ _tag: 'Told', first: { id: 1, note: 5 }, ninth: null, note: 5 }])
  expect(Schema.is(Machine.records(step))(emitted[0])).toBe(true)
  const list = { ...emitted[0], first: [{ id: 1, note: 5 }] }
  expect(Schema.is(Machine.records(step))(list)).toBe(false)
})
