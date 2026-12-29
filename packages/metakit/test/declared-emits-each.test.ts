import { Arr, Path, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'

const Row = Schema.Struct({ id: Schema.String, at: Schema.NullOr(Schema.Int), n: Schema.Int })
const Rows = Arr.keyed(Row, row => row.id)
const list = Path.from(Schema.Struct({ rows: Rows })).rows
const input = Schema.Struct({})
const base = Transition.contract({ state: Row, input })
type Paths = Transition.TransitionPaths<typeof Row.Type, typeof input.Type, Transition.NoSupplied>
const move = {
  apply: ({ state }: Paths) => [Transition.set(state.n, 1)],
  emits: ({ state }: Paths) => [Transition.emit('Moved', { at: state.at })],
}

const nullable = Schema.TaggedStruct('Moved', { at: Schema.NullOr(Schema.Int) })
const option = Schema.TaggedStruct('Moved', { at: Schema.Option(Schema.Int) })
const optional = Schema.TaggedStruct('Moved', { at: Schema.optionalKey(Schema.Int) })
const undef = Schema.TaggedStruct('Moved', { at: Schema.UndefinedOr(Schema.Int) })

const destinations = [
  ['undeclared', base.implement(move), nullable, { at: null }, { at: 2 }],
  ['nullable', base.emits(nullable).implement(move), nullable, { at: null }, { at: 2 }],
  // @ts-expect-error #985 the declared field still requires the stored representation
  ['undefined', base.emits(undef).implement(move), undef, { at: undefined }, { at: 2 }],
  // @ts-expect-error #985 the declared field still requires the stored representation
  ['optional', base.emits(optional).implement(move), optional, {}, { at: 2 }],
  [
    'Option',
    // @ts-expect-error #985 the declared field still requires the stored representation
    base.emits(option).implement(move),
    option,
    { at: Option.none() },
    { at: Option.some(2) },
  ],
] as const

for (const [name, transition, schema, absent, present] of destinations) {
  describe(`Machine.each with ${name} destination`, () => {
    const child: Transition.Transition<
      typeof Row.Type,
      typeof input.Type,
      { readonly _tag: 'Moved' }
    > = transition
    const machine = Machine.make({ state: Row, transitions: { Move: child } })
    const placed = Machine.each(list, machine).transitions.Move
    const compiled = Compile.transition(placed)
    for (const [at, fields] of [
      [null, absent],
      [2, present],
    ] as const) {
      const other = { id: 'other', at: 8, n: 0 }
      const target = { id: 'target', at, n: 0 }
      const state = { rows: Keyed.make(Rows, [other, target]) }
      const key = { id: target.id }
      const live = () => Result.getOrThrow(Transition.step(placed, state, key))
      it(`selects the addressed row and agrees with the child and compiled step at ${at}`, () => {
        const direct = Result.getOrThrow(Transition.step(child, target, {}))
        const result = live()
        expect(result.emitted).toMatchObject([{ _tag: 'Moved' }])
        expect(result.emitted).toStrictEqual(direct.emitted)
        expect(Keyed.toArray(result.state.rows)).toStrictEqual([other, { ...target, n: 1 }])
        const answer = compiled(state, key)
        expect(answer.ok).toBe(true)
        if (answer.ok) expect(answer.emitted).toStrictEqual(result.emitted)
      })

      // Agreement alone cannot tell whether every reader has lost the same destination.
      const pending =
        name === 'Option' || (at === null && (name === 'undefined' || name === 'optional'))
      it(`places ${at} under the destination after Machine.each (#985)`, { fails: pending }, () => {
        const { emitted } = live()
        expect(emitted).toStrictEqual([{ _tag: 'Moved', ...fields }])
        expect(emitted.map(Schema.is(schema))).toStrictEqual([true])
      })
    }
  })
}
