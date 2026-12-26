import { Option, Schema } from 'effect'
import { Arr, Bool, Eq, Expr, Node, Num, Path, Transition, Verdict } from '@doeixd/metakit'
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
    write: Transition.insert(state.items, input, { key: each => each.title }),
    parts: () => ({ element: [path('input')], key: 'title' }),
  },
  {
    name: 'removeWhere',
    write: Transition.remove(state.items, state.label),
    parts: (prefix: string[]) => ({
      test: { args: [path('id'), path('state', ...prefix, 'label')] },
    }),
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
    if (Transition.Way.$is('removeWhere')(moved) && Node.$is('Call')(moved.test)) {
      expect(moved.test.args[0]).toMatchObject({ bound: way.binder })
    }
    if (Transition.Way.$is('patchWhere')(moved)) {
      expect(moved.test).toMatchObject({ bound: way.binder })
    }
  }
})

it('reads the narrower way from a key-only patchWhere, and a boolean test as removeWhere', () => {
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
  expect(Transition.wayOf(removed)).toMatchObject({ _tag: 'removeWhere', test: path('done') })
})

it('reads a keep by a negated key comparison not made with true as set', () => {
  const removal = Transition.remove(state.items, input.id)
  const { node } = removal.value
  if (!Node.$is('Rows')(node) || Option.isNone(node.where)) throw new Error('Expected a removal')
  const negation = node.where.value
  if (!Node.$is('Call')(negation)) throw new Error('Expected a negation')
  // `not(is(is(id, by), true))` becomes `not(is(id, by))`, the term `remove` built before B5.
  const withTrue = negation.args[0]
  if (withTrue === undefined || !Node.$is('Call')(withTrue))
    throw new Error('Expected a comparison')
  const keyed = Node.Call({ ...negation, args: [withTrue.args[0]!] })
  const value = wrap(Node.Rows({ ...node, where: Option.some(keyed) }))
  expect(Transition.wayOf({ ...removal, value })).toEqual(Transition.Way.set())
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
  // `same` reads as an add of the same amount; two adds do not decide, since each step checks
  // its total against its Schema and which one refuses depends on the order.
  expect(Transition.wayOf(same.writes[0]!)).toEqual(Transition.wayOf(add.writes[0]!))
  const verdict = Pairs.commutes(add, same)
  expect(Verdict.isUnknown(verdict) && verdict.reason).toContain(
    'a add and a add of "count" do not decide',
  )
  expect(Transition.wayOf(other.writes[0]!)).toEqual(Transition.Way.set())
})

it('reads the write of Machine.each as a patch at the input key, its guard left to when', () => {
  const Rename = Transition.make({
    state: Item,
    input: Schema.Struct({ title: Schema.String }),
    when: ({ state }) => state.done,
    apply: ({ state, input }) => [Transition.set(state.title, input.title)],
  })
  const Keyed = Schema.Struct({ items: Arr.keyed(Item, each => each.id) })
  const each = Machine.each(
    Path.from(Keyed).items,
    Machine.make({ state: Item, transitions: { Rename } }),
  )
  expect(Transition.wayOf(each.transitions.Rename.writes[0]!)).toMatchObject({
    _tag: 'patch',
    key: 'id',
    value: path('input', 'id'),
    set: [['title', path('input', 'title')]],
  })
})

const reads = (field: string, binder: Node.Binder) =>
  Node.Path({ segments: [field], ast: Option.none(), bound: binder })

/** An insert by `input.id`, rebuilt by hand so a test can change one node of it. */
const insertParts = () => {
  const write = Transition.insert(state.items, { id: input.id, title: input.title, done: false })
  const { node } = write.value
  if (!Node.$is('If')(node)) throw new Error('Expected an insertion condition')
  const { cond, otherwise } = node
  if (!Node.$is('Call')(cond) || !Node.$is('Call')(otherwise)) throw new Error('Expected calls')
  const present = cond.args[1]
  if (present === undefined || !Node.$is('Rows')(present) || Option.isNone(present.where))
    throw new Error('Expected a presence test')
  const test = present.where.value
  if (!Node.$is('Call')(test)) throw new Error('Expected a comparison')
  return { write, node, cond, otherwise, present, test }
}

it('does not recognise an insert that appends a field twice, for the last copy is the one kept', () => {
  const { write, node, cond, otherwise } = insertParts()
  const [list, , id, title] = otherwise.args
  const appended = Node.Call({
    ...otherwise,
    args: [
      list!,
      Node.Lit({
        value: [
          ['id', false],
          ['id', false],
        ],
      }),
      id!,
      title!,
    ],
  })
  const twice = { ...write, value: wrap(Node.If({ ...node, cond, otherwise: appended })) }
  expect(Transition.wayOf(twice)).toEqual(Transition.Way.set())
  const step = Transition.make({ state: State, input: Input, apply: () => [twice] })
  expect(Verdict.isTrue(Pairs.idempotent(step))).toBe(false)
})

it('does not recognise an append of a field twice', () => {
  const { write, otherwise } = insertParts()
  const [list, , id] = otherwise.args
  const value = wrap(
    Node.Call({
      ...otherwise,
      args: [
        list!,
        Node.Lit({
          value: [
            ['id', false],
            ['id', false],
          ],
        }),
        id!,
        id!,
      ],
    }),
  )
  expect(Transition.wayOf({ ...write, value })).toEqual(Transition.Way.set())
})

it('does not let a patch commute with a removal whose test reads the field it sets', () => {
  const odd = Transition.removeWhere(state.items, row => Eq.is(row.id, row.title))
  const patched = Transition.patch(state.items, input.id, () => ({ title: input.title }))
  const make = (write: Transition.WriteEquation<typeof State.Type, typeof Input.Type>) =>
    Transition.make({ state: State, input: Input, apply: () => [write] })
  expect(Verdict.isTrue(Pairs.commutes(make(patched), make(odd)))).toBe(false)
})

it('does not recognise a patch of the elements whose key is not the value as a keyed patch', () => {
  const patched = Transition.patch(state.items, input.id, () => ({ title: input.title }))
  const { node } = patched.value
  if (!Node.$is('Rows')(node) || Option.isNone(node.where)) throw new Error('Expected a patch')
  const others = Node.Rows({
    ...node,
    where: Option.some(Node.Call({ op: Bool.notOp, args: [node.where.value] })),
  })
  expect(Transition.wayOf({ ...patched, value: wrap(others) })._tag).toBe('patchWhere')
})

it('does not recognise an insert whose key is read from the element it searches', () => {
  const { write, node, cond, otherwise, present, test } = insertParts()
  const by = reads('title', present.binder)
  const searched = Node.Rows({
    ...present,
    where: Option.some(Node.Call({ ...test, args: [test.args[0]!, by] })),
  })
  const appended = Node.Call({
    ...otherwise,
    args: [otherwise.args[0]!, otherwise.args[1]!, by, ...otherwise.args.slice(3)],
  })
  const check = cond.args[0]
  if (check === undefined || !Node.$is('Call')(check)) throw new Error('Expected a validity check')
  const valid = Node.Call({ ...check, args: [by, by] })
  const value = wrap(
    Node.If({
      ...node,
      cond: Node.Call({ ...cond, args: [valid, searched] }),
      otherwise: appended,
    }),
  )
  expect(Transition.wayOf({ ...write, value })._tag).toBe('set')
})
