/**
 * A keyed list as an element of a list: `append`, `setAt` and `patchWhere` take the held list, a
 * path to one or the array of its rows, and store the held table.
 */
import { Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Keyed from '@doeixd/metakit/keyed'

const Items = Arr.keyed(Schema.Struct({ id: Schema.Int }), r => r.id)
const Model = Schema.Struct({ groups: Schema.Array(Items) })
const rowsOf = (...ids: ReadonlyArray<number>) => ids.map(id => ({ id }))
const held = (...ids: ReadonlyArray<number>) => Keyed.make(Items, rowsOf(...ids))
const start = { groups: [held(1)] }

const Given = Schema.Struct({ add: Items })
const ByPath = () =>
  Transition.make({
    state: Model,
    input: Given,
    apply: ({ state, input }) => [Transition.append(state.groups, input.add)],
  })
const ByValue = () =>
  Transition.make({
    state: Model,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.append(state.groups, held(7, 8))],
  })
const ByRows = () =>
  Transition.make({
    state: Model,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.append(state.groups, rowsOf(7, 8))],
  })
const SetAt = () =>
  Transition.make({
    state: Model,
    input: Schema.Struct({ at: Schema.Int, add: Items }),
    apply: ({ state, input }) => [Transition.setAt(state.groups, input.at, input.add)],
  })
const SetAtValue = () =>
  Transition.make({
    state: Model,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.setAt(state.groups, 0, held(5))],
  })

const Group = Schema.Struct({ name: Schema.String, rows: Items })
const Groups = Schema.Struct({ groups: Schema.Array(Group) })
const NamedByPath = () =>
  Transition.make({
    state: Groups,
    input: Schema.Struct({ add: Items }),
    apply: ({ state, input }) => [Transition.append(state.groups, { name: 'b', rows: input.add })],
  })
const WholeRecord = () =>
  Transition.make({
    state: Groups,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.setAt(state.groups, 0, { name: 'w', rows: held(4) })],
  })
const NamedByValue = () =>
  Transition.make({
    state: Groups,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.append(state.groups, { name: 'c', rows: held(3) })],
  })
const ReplacedByValue = () =>
  Transition.make({
    state: Groups,
    input: Schema.Struct({}),
    apply: ({ state }) => [
      Transition.patchWhere(
        state.groups,
        each => Eq.is(each.name, 'a'),
        () => ({ rows: held(9) }),
      ),
    ],
  })
const ReplacedByPath = () =>
  Transition.make({
    state: Groups,
    input: Schema.Struct({ add: Items }),
    apply: ({ state, input }) => [
      Transition.patchWhere(
        state.groups,
        each => Eq.is(each.name, 'a'),
        () => ({ rows: input.add }),
      ),
    ],
  })

const idsOf = (list: unknown) =>
  Keyed.toArray(list as (typeof start.groups)[number]).map(row => row.id)
const storedWell = (state: unknown) => {
  expect(Schema.is(Model)(state)).toBe(true)
  for (const group of (state as typeof start).groups) expect(Keyed.isKeyed(group)).toBe(true)
}

describe('a keyed list written as an element of a list', () => {
  it.each([
    ['a path to one', ByPath, { add: held(2) }, [1, 2]],
    ['the held list', ByValue, {}, [1, 7, 8]],
    ['the array of its rows', ByRows, {}, [1, 7, 8]],
  ] as const)('append takes %s and stores a held table', (_name, definition, input, ids) => {
    const next = Result.getOrThrow(Transition.run(definition() as never, start, input as never))
    storedWell(next)
    expect((next as typeof start).groups.map(idsOf).flat()).toEqual(ids)
    expect(Keyed.isKeyed((next as typeof start).groups.at(-1))).toBe(true)
  })

  it('setAt replaces an element by a held list or a path to one', () => {
    const two = { groups: [held(1), held(2)] }
    const byPath = Result.getOrThrow(Transition.run(SetAt(), two, { at: 1, add: held(4) }))
    storedWell(byPath)
    expect(byPath.groups.map(idsOf)).toEqual([[1], [4]])
    const byValue = Result.getOrThrow(Transition.run(SetAtValue(), two, {}))
    storedWell(byValue)
    expect(byValue.groups.map(idsOf)).toEqual([[5], [2]])
  })

  it('a record element and a patch take a held list or a path in a field', () => {
    const before = { groups: [{ name: 'a', rows: held(1) }] }
    const rowsOfGroups = (state: {
      readonly groups: ReadonlyArray<(typeof before.groups)[number]>
    }) => state.groups.map(group => [group.name, idsOf(group.rows), Keyed.isKeyed(group.rows)])
    expect(
      rowsOfGroups(Result.getOrThrow(Transition.run(NamedByPath(), before, { add: held(2) }))),
    ).toEqual([
      ['a', [1], true],
      ['b', [2], true],
    ])
    expect(rowsOfGroups(Result.getOrThrow(Transition.run(NamedByValue(), before, {})))).toEqual([
      ['a', [1], true],
      ['c', [3], true],
    ])
    expect(rowsOfGroups(Result.getOrThrow(Transition.run(WholeRecord(), before, {})))).toEqual([
      ['w', [4], true],
    ])
    expect(rowsOfGroups(Result.getOrThrow(Transition.run(ReplacedByValue(), before, {})))).toEqual([
      ['a', [9], true],
    ])
    expect(
      rowsOfGroups(Result.getOrThrow(Transition.run(ReplacedByPath(), before, { add: held(6) }))),
    ).toEqual([['a', [6], true]])
  })

  it.each([
    ['the held list', ByValue, {}],
    ['the rows', ByRows, {}],
  ] as const)('the compiled step agrees with the step (%s)', (_name, definition, input) => {
    const stepped = Result.getOrThrow(Transition.step(definition() as never, start, input as never))
    const compiled = Compile.transition(definition() as never) as unknown as (
      state: unknown,
      input: unknown,
    ) => { readonly ok: boolean; readonly state: typeof start }
    const printed = compiled(start, input)
    expect(printed.ok).toBe(true)
    expect(printed.state.groups.map(idsOf)).toEqual(
      (stepped.state as typeof start).groups.map(idsOf),
    )
  })

  it('the compiler declines a keyed list in the input by name', () => {
    expect(() => Compile.transition(ByPath())).toThrow(/a keyed list in the input/)
  })
})
