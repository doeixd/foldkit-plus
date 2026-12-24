import { Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Arr, Path, Rec, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'
import { specializingFront } from '../src/passes/specialize.js'

const extra = <const Prefix extends string>(prefix: Prefix) =>
  Schema.Record(Schema.TemplateLiteral([prefix, Schema.String]), Schema.Unknown)
const Contents = Schema.Struct({ count: Schema.Int, label: Schema.String })
const Box = Schema.StructWithRest(Contents, [extra('e'), extra('_'), extra('con'), extra('un')])
const Field = Schema.StructWithRest(
  Schema.Struct({ box: Box, flag: Schema.NullOr(Schema.Boolean) }),
  [extra('m'), extra('e')],
)
const Row = Schema.Struct({ id: Schema.Int, field: Field })
const Rows = Arr.keyed(Row, r => r.id)
const Root = Schema.Struct({ rows: Rows })
const base = { state: Row, input: Schema.Struct({ next: Schema.Int }) }
const edit = Transition.make({
  ...base,
  apply: ({ state, input }) => [Transition.set(state.field.box.count, input.next)],
})
const replace = Transition.make({
  ...base,
  apply: ({ state, input }) => [
    Transition.set(
      state.field.box,
      Rec.make(Contents, { count: input.next, label: state.field.box.label }),
    ),
  ],
})
const multi = Transition.make({
  ...base,
  apply: ({ state, input }) => [
    Transition.set(state.field.box.count, input.next),
    Transition.set(state.field.box.label, 'next'),
    Transition.set(state.field.flag, true),
  ],
})
const child = Machine.make({ state: Row, transitions: { edit, replace, multi } })
const placed = Machine.each(Path.from(Root).rows, child).transitions
const box = {
  count: 0,
  label: '\ud800',
  extras: { x: 5 },
  ['__proto__']: { data: 12 },
  constructor: 'kept',
}
const row = { id: 1, field: { box, flag: null, memo: '\ud801', empty: null } }
const input = { id: 1, next: 5 }
const state = { rows: Keyed.make(Rows, [row]) }

it.each(['edit', 'replace', 'multi'] as const)(
  'preserves declared dynamic keys outside the child %s',
  key => {
    const arm = placed[key]
    const expected = Result.getOrThrow(
      Transition.step(child.transitions[key], row, { next: 5 }),
    ).state
    for (const step of [
      arm,
      Compile.Front.transition(specializingFront({ partial: { state, input } }), arm),
    ]) {
      const next = Result.getOrThrow(Transition.step(step, state, input))
      const actual = Keyed.toArray(next.state.rows)[0]!
      expect(actual).toStrictEqual(expected)
      expect(Object.hasOwn(actual.field.box, '__proto__')).toBe(key !== 'replace')
      expect(Object.getPrototypeOf(actual.field.box)).toBe(Object.prototype)
      expect(Object.hasOwn(actual.field, 'empty')).toBe(true)
      expect(Object.hasOwn(actual.field, 'missing')).toBe(false)
    }
  },
)

it('refuses to lower an indexed row with no portable admission check', () => {
  expect(() => Compile.transition(placed.edit)).toThrow(
    /a row Schema whose whole check has no plain form/,
  )
})

it('does not read a getter from the indexed record', () => {
  let reads = 0
  const bad = {
    ...row,
    field: {
      ...row.field,
      box: {
        ...box,
        get unseen() {
          reads++
          return 3
        },
      },
    },
  }
  const from = { rows: Keyed.make(Rows, [bad]) }
  const result = Transition.step(placed.edit, from, input)
  expect(reads).toBe(0)
  expect(Result.isFailure(result)).toBe(true)
})

it('still closes whole writes of a field with no index signature', () => {
  const Closed = Schema.Struct({ id: Schema.Int, field: Contents })
  const closedRows = Arr.keyed(Closed, r => r.id)
  const closedRoot = Schema.Struct({ rows: closedRows })
  const change = Transition.make({
    state: Closed,
    input: Contents,
    apply: ({ state, input }) => [Transition.set(state.field, input)],
  })
  const arm = Machine.each(
    Path.from(closedRoot).rows,
    Machine.make({ state: Closed, transitions: { change } }),
  ).transitions.change
  const before = { rows: Keyed.make(closedRows, [{ id: 1, field: box }]) }
  const after = Result.getOrThrow(Transition.step(arm, before, { id: 1, count: 8, label: 'after' }))
  expect(Keyed.toArray(after.state.rows)[0]!.field).toStrictEqual({ count: 8, label: 'after' })
})
