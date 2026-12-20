/**
 * Every door that writes a value into a place stores the fields that place's
 * Schema declares (#915), because every one runs the writer's plan
 * (`writePlanOf`): a struct wider than its place, written at depth through
 * each door, leaves the undeclared key out. `Path.set` ran a second, light
 * interpreter of the plan (`holdOptionAst`) that kept the key.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Path, Rec, Transition } from '@doeixd/metakit'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'
import * as Migration from '@doeixd/metakit/migration'

const X = Schema.Struct({ x: Schema.Int })
const XY = Schema.Struct({ x: Schema.Int, y: Schema.Int })
const Row = Schema.Struct({ id: Schema.String, in: X })
const Rows = Arr.keyed(Row, each => each.id)
const Deep = Schema.Struct({ in: X })
/** Places of every form, and no keyed list or set: `Path.set` found no plan on such a Schema. */
const fields = {
  r: Deep,
  list: Schema.Array(Deep),
  xs: Schema.Array(X),
  o: Schema.Option(Deep),
  t: Schema.Union([
    Schema.TaggedStruct('A', { in: X }),
    Schema.TaggedStruct('B', { z: Schema.Int }),
  ]),
  record: Schema.Record(Schema.String, Deep),
  plain: Schema.Array(Row),
}
const Plain = Schema.Struct(fields)
const State = Schema.Struct({ ...fields, rows: Rows })
type State = typeof State.Type
const plainStart: typeof Plain.Type = {
  r: { in: { x: 0 } },
  list: [{ in: { x: 0 } }],
  xs: [{ x: 0 }],
  o: Option.none(),
  t: { _tag: 'B', z: 0 },
  record: {},
  plain: [{ id: 'a', in: { x: 0 } }],
}
const start: State = { ...plainStart, rows: Keyed.make(Rows, [{ id: 'a', in: { x: 0 } }]) }
const wide = { x: 1, y: 2 }
const Input = Schema.Struct({ p: XY })
const input = { p: wide }

/** Every place in `value` and the key that holds it, at every depth. */
const entriesOf = (value: unknown, at = ''): ReadonlyArray<readonly [string, unknown]> => {
  if (Option.isOption(value)) return Option.isSome(value) ? entriesOf(value.value, at) : []
  if (Keyed.isKeyed(value)) return entriesOf(value.toArray(), at)
  if (Array.isArray(value)) return value.flatMap((each, index) => entriesOf(each, `${at}.${index}`))
  if (typeof value !== 'object' || value === null) return []
  return Object.entries(value).flatMap(([key, each]) => [
    [`${at}.${key}`, each] as const,
    ...entriesOf(each, `${at}.${key}`),
  ])
}

/** The keys no place declares (`y`, `extra`), and whether the write reached its place (an `x` of 1). */
const written = (value: unknown) => {
  const entries = entriesOf(value)
  return {
    outside: entries.flatMap(([at]) => (/\.(y|extra)$/.test(at) ? [at] : [])),
    reached: entries.some(([at, each]) => at.endsWith('.x') && each === 1),
  }
}

const P = Path.from(State)
const Q = Path.from(Plain)

const wider = { ...plainStart, r: { in: wide }, extra: 1 }

/** A field of a tagged union that each variant declares by its own struct: the tag decides which. */
const Variants = Schema.Union([
  Schema.TaggedStruct('A', { v: X }),
  Schema.TaggedStruct('B', { v: XY }),
])
const V = Path.from(Variants)

/** The state after a step whose writes are `apply`'s. */
const stepped = (
  apply: Parameters<typeof Transition.make<typeof State, typeof Input>>[0]['apply'],
) =>
  Result.getOrThrow(
    Transition.step(Transition.make({ state: State, input: Input, apply }), start, input),
  ).state

/** Each door, writing `wide` (a struct with `y`, which no place declares) at depth. */
const doors: ReadonlyArray<readonly [string, () => unknown]> = [
  // A Schema with no keyed list or set: `Path.set` ran its light interpreter here, not the plan.
  ['Path.set at a nested struct', () => Path.set(Q.r.in, plainStart, wide)],
  ['Path.set at a struct holding one', () => Path.set(Q.r, plainStart, { in: wide })],
  ['Path.set at a list of structs', () => Path.set(Q.list, plainStart, [{ in: wide }])],
  ["Path.set at a list's struct", () => Path.set(Q.xs, plainStart, [wide])],
  ['Path.set at an Option of a struct', () => Path.set(Q.o, plainStart, { in: wide })],
  ['Path.set at a tagged variant', () => Path.set(Q.t, plainStart, { _tag: 'A', in: wide })],
  ["Path.set at a record's value", () => Path.set(Q.record, plainStart, { k: { in: wide } })],
  ['Path.set at the whole state', () => Path.set(Q, plainStart, wider)],
  ["Path.set at a variant's field", () => Path.set(V.v, { _tag: 'A', v: { x: 0 } }, wide)],
  ['Path.set beside a keyed list', () => Path.set(P.r.in, start, wide)],
  ['Path.set at a keyed list', () => Path.set(P.rows, start, [{ id: 'b', in: wide }])],
  ['Transition.set', () => stepped(({ state, input }) => [Transition.set(state.r.in, input.p)])],
  [
    'Transition.setAt',
    () => stepped(({ state, input }) => [Transition.setAt(state.xs, 0, input.p)]),
  ],
  [
    'Transition.replace',
    () => stepped(({ state, input }) => [Transition.replace(state.r, Deep, { in: input.p })]),
  ],
  [
    'Rec.make',
    () => stepped(({ state, input }) => [Transition.set(state.r, Rec.make(Deep, { in: input.p }))]),
  ],
  [
    'Rec.with',
    () =>
      stepped(({ state, input }) => [Transition.set(state.r, Rec.with(state.r, { in: input.p }))]),
  ],
  [
    'Transition.patch of a keyed list',
    () =>
      stepped(({ state, input }) => [Transition.patch(state.rows, 'a', () => ({ in: input.p }))]),
  ],
  [
    'Transition.patchWhere of a plain list',
    () =>
      stepped(({ state, input }) => [
        Transition.patchWhere(
          state.plain,
          () => true,
          () => ({ in: input.p }),
        ),
      ]),
  ],
  [
    'Machine.each',
    () => {
      const child = Machine.make({
        state: Row,
        transitions: {
          Put: Transition.make({
            state: Row,
            input: Input,
            apply: $ => [Transition.set($.state.in, $.input.p)],
          }),
        },
      })
      const app = Machine.compose({
        state: State,
        transitions: {},
        children: { '': Machine.each(P.rows, child) },
      })
      return Result.getOrThrow(
        Machine.dispatch(app, start, { _tag: 'Put', input: { id: 'a', ...input } }),
      ).state
    },
  ],
  [
    'Migration.run',
    () => {
      const From = Schema.Struct({ r: Schema.Struct({ in: XY }) })
      const m = Migration.make({
        from: From,
        to: Schema.Struct({ r: Deep }),
        transform: ({ from }) => from,
      })
      return Result.getOrThrow(Migration.run(m, { r: { in: wide } }))
    },
  ],
]

describe('every door that writes stores the declared fields alone (#915)', () => {
  it.each(doors)('%s', (_, write) => {
    expect(written(write())).toEqual({ outside: [], reached: true })
  })
})
