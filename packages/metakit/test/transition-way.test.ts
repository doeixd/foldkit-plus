import { Schema } from 'effect'
import { Eq, Expr, Node, Num, Path, Transition, Verdict } from '@doeixd/metakit'
import { wrap } from '@doeixd/metakit/build'
import * as Machine from '@doeixd/metakit/machine'
import * as Operation from '@doeixd/metakit/operation'
import { expect, it } from 'vitest'
import * as Pairs from '@doeixd/metakit/pairs'

const Item = Schema.Struct({ id: Schema.String, title: Schema.String, done: Schema.Boolean })
const Count = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }))
const State = Schema.Struct({
  items: Schema.Array(Item),
  tags: Schema.Array(Schema.String),
  count: Count,
  other: Count,
  label: Schema.String,
})
const Input = Item
const Parent = Schema.Struct({ child: State })
const { state, input } = Transition.pathsOf(State, Input, {})
const join = Operation.define({
  id: 'test.join',
  version: 1,
  args: [Schema.String, Schema.String],
  returns: Schema.String,
})

const path = (...segments: string[]) => ({ _tag: 'Path', segments })
const lit = (value: unknown) => ({ _tag: 'Lit', value })

const cases = [
  { name: 'set', write: Transition.set(state.count, 0), parts: () => ({}) },
  {
    name: 'add',
    write: Transition.add(state.count, state.other),
    parts: (prefix: string[]) => ({ amount: path('state', ...prefix, 'other') }),
  },
  {
    name: 'combine',
    write: Transition.combine(state.label, join, input.title),
    parts: () => ({ op: join.descriptor, value: path('input', 'title') }),
  },
  {
    name: 'append',
    write: Transition.append(state.items, { id: input.id, title: input.title, done: false }),
    parts: () => ({ element: [path('input', 'id'), path('input', 'title'), lit(false)] }),
  },
  {
    name: 'insert',
    write: Transition.insert(state.items, input, { key: 'title' }),
    parts: () => ({ element: [path('input')], key: 'title' }),
  },
  {
    name: 'remove',
    write: Transition.remove(state.items, state.label),
    parts: (prefix: string[]) => ({ key: 'id', value: path('state', ...prefix, 'label') }),
  },
  {
    name: 'removeWhere',
    write: Transition.removeWhere(state.items, row => Eq.is(row.title, state.label)),
    parts: (prefix: string[]) => ({
      test: { args: [path('title'), path('state', ...prefix, 'label')] },
    }),
  },
  {
    name: 'patch',
    write: Transition.patch(state.items, input.id, row => ({ title: row.title })),
    parts: () => ({ key: 'id', value: path('input', 'id'), set: [['title', path('title')]] }),
  },
  {
    name: 'patchWhere',
    write: Transition.patchWhere(
      state.items,
      row => row.done,
      () => ({ title: state.label }),
    ),
    parts: (prefix: string[]) => ({
      test: path('done'),
      set: [['title', path('state', ...prefix, 'label')]],
    }),
  },
  {
    name: 'include',
    write: Transition.include(state.tags, input.title),
    parts: () => ({ value: path('input', 'title') }),
  },
  {
    name: 'exclude',
    write: Transition.exclude(state.tags, input.title),
    parts: () => ({ value: path('input', 'title') }),
  },
  {
    name: 'move',
    write: Transition.move(state.items, input.id, state.other),
    parts: (prefix: string[]) => ({
      key: 'id',
      value: path('input', 'id'),
      toIndex: path('state', ...prefix, 'other'),
    }),
  },
] as const

it.each(cases)('recognises $name before and after lifting', ({ name, write, parts }) => {
  const transition = Transition.make({ state: State, input: Input, apply: () => [write] })
  const lifted = Transition.lift(Path.from(Parent).child, transition)
  const way = Transition.wayOf(write)
  const moved = Transition.wayOf(lifted.writes[0]!)
  expect(way).toMatchObject({ _tag: name, ...parts([]) })
  expect(moved).toMatchObject({ _tag: name, ...parts(['child']) })

  if ('binder' in way && 'binder' in moved) {
    expect(moved.binder).toBe(way.binder)
    if (Transition.Way.$is('patch')(moved)) {
      expect(moved.set[0]?.[1]).toMatchObject({ bound: way.binder })
    }
  }
})

it('reads the narrower way from a key-only patchWhere and a boolean-key removeWhere', () => {
  const changed = Transition.patchWhere(
    state.items,
    row => Eq.is(row.id, input.id),
    () => ({
      title: input.title,
    }),
  )
  const removed = Transition.removeWhere(state.items, row => row.done)
  expect(Transition.wayOf(changed)).toMatchObject({
    _tag: 'patch',
    key: 'id',
    value: path('input', 'id'),
    set: [['title', path('input', 'title')]],
  })
  expect(Transition.wayOf(removed)).toEqual(
    Transition.Way.remove({ key: 'done', value: Node.Lit({ value: true }) }),
  )
})

it('keeps a comparison of two fields of the same element as patchWhere', () => {
  const write = Transition.patchWhere(
    state.items,
    row => Eq.is(row.id, row.title),
    () => ({ done: true }),
  )
  expect(Transition.wayOf(write)).toMatchObject({
    _tag: 'patchWhere',
    test: { args: [path('id'), path('title')] },
  })
})

it('keeps insert with a computed record key after lifting', () => {
  const id = Expr.opaque({ name: 'id', reads: [state.label] }, env => env.state.label)
  const insert = Transition.insert(state.items, { id, title: input.title, done: false })
  const lifted = Transition.lift(
    Path.from(Parent).child,
    Transition.make({ state: State, input: Input, apply: () => [insert] }),
  )
  expect(Transition.wayOf(lifted.writes[0]!)).toMatchObject({
    _tag: 'insert',
    key: 'id',
    element: [{ _tag: 'Opaque', name: 'id' }, path('input', 'title'), lit(false)],
  })
})

it('does not recognise an insert whose guard checks a different key from the appended one', () => {
  const inserted = Transition.insert(state.items, input).value.node
  const appended = Transition.append(state.items, { id: 'other', title: input.title, done: false })
  if (!Node.$is('If')(inserted)) throw new Error('Expected an insertion condition')
  const value = wrap(Node.If({ ...inserted, otherwise: appended.value.node }))
  expect(Transition.wayOf({ target: appended.target, value })).toEqual(Transition.Way.set())
})

it('reads the way of the value and requires the first operand to read the target', () => {
  const made = (write: Transition.WriteEquation<typeof State.Type, typeof Input.Type>) =>
    Transition.make({ state: State, input: Input, apply: () => [write] })
  const add = made(Transition.add(state.count, 1))
  const same = made(Transition.set(state.count, Num.add(state.count, 1)))
  const other = made(Transition.set(state.count, Num.add(state.other, 1)))
  expect(Verdict.isTrue(Pairs.commutes(add, same))).toBe(true)
  expect(Transition.wayOf(other.writes[0]!)).toEqual(Transition.Way.set())
})

it('reads the conditional patch from Machine.each as patchWhere', () => {
  const Rename = Transition.make({
    state: Item,
    input: Input,
    when: ({ state }) => state.done,
    apply: ({ state, input }) => [Transition.set(state.title, input.title)],
  })
  const each = Machine.each(
    Path.from(State).items,
    'id',
    Machine.make({ state: Item, transitions: { Rename } }),
  )
  expect(Transition.wayOf(each.transitions.Rename.writes[0]!)).toMatchObject({
    _tag: 'patchWhere',
    set: [['title', path('input', 'title')]],
  })
})
