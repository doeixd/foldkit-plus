/**
 * `Machine.each` agrees with its child run on the addressed element: the
 * lifted input keeps the child's checks, an element is addressed by the
 * evaluator's equality (`Eq.is`, lone surrogates as U+FFFD), and an element
 * not addressed is never asked the child's guard. A step writes absence as
 * absence: an opaque step that deletes an optional key deletes it, and null
 * written onto a key that is not there leaves it out.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Num, Ord, Path, Transition } from '@doeixd/metakit'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'
import { started } from './support/started.js'

const Child = Schema.Struct({
  id: Schema.String,
  n: Schema.Number,
  meta: Schema.Struct({ m: Schema.Number }),
})
const Items = Arr.keyed(Child, each => each.id)
const Outer = Schema.Struct({ items: Items })
type Outer = typeof Outer.Type

const Positive = Schema.Struct({ v: Schema.Number }).check(Schema.makeFilter(input => input.v > 0))

const child = Machine.make({
  state: Child,
  transitions: {
    // One write to a field of the element: the lifted step is one patch of the list.
    SetN: Transition.make({
      state: Child,
      input: Positive,
      apply: $ => [Transition.set($.state.n, $.input.v)],
    }),
    Bump: Transition.make({
      state: Child,
      input: Schema.Struct({}),
      when: $ => Ord.lt(Num.add($.state.n, 1), 100),
      apply: $ => [Transition.set($.state.n, 7)],
      emits: $ => [Transition.emit('Saw', { n: $.state.n })],
    }),
    // A write under a field of the element: the lifted patch takes the field from the child's step on the row.
    SetM: Transition.make({
      state: Child,
      input: Positive,
      apply: $ => [Transition.set($.state.meta.m, $.input.v)],
    }),
    BumpM: Transition.make({
      state: Child,
      input: Schema.Struct({}),
      when: $ => Ord.lt(Num.add($.state.n, 1), 100),
      apply: $ => [Transition.set($.state.meta.m, 7)],
      emits: $ => [Transition.emit('Saw', { n: $.state.n })],
    }),
  },
})

const app = Machine.compose({
  state: Outer,
  transitions: {},
  children: { '': Machine.each(Path.from(Outer).items, child) },
})

const item = (id: string, n: number) => ({ id, n, meta: { m: 0 } })
const outer = (...rows: ReadonlyArray<ReturnType<typeof item>>): Outer => ({
  items: Keyed.make(Items, rows),
})

describe('Machine.each keeps the child input checks', () => {
  it.each(['SetN', 'SetM'] as const)('%s refuses an input the child refuses', tag => {
    const state = outer(item('a', 1))
    const lifted = Machine.dispatch(app, state, { _tag: tag, input: { id: 'a', v: -5 } })
    expect(Result.isFailure(lifted)).toBe(true)
    const accepted = Machine.dispatch(app, state, { _tag: tag, input: { id: 'a', v: 5 } })
    expect(Result.isSuccess(accepted)).toBe(true)
  })

  it('checks the key and the child input in the lifted input Schema', () => {
    const lifted = Machine.each(Path.from(Outer).items, child).transitions.SetN
    const accepts = Schema.is(Option.getOrThrow(lifted.inputSchema))
    expect(accepts({ id: 'a', v: 5 })).toBe(true)
    expect(accepts({ id: 3, v: 5 })).toBe(false)
    expect(accepts({ id: 'a', v: -5 })).toBe(false)
  })

  it('refuses at definition a child whose input is not a struct', () => {
    const Bare = Machine.make({
      state: Child,
      transitions: {
        Bare: Transition.make({
          state: Child,
          input: Schema.Struct({ v: Schema.Number }).pipe(
            Schema.decodeTo(Schema.Struct({ v: Schema.Number })),
          ),
          apply: $ => [Transition.set($.state.n, $.input.v)],
        }),
      },
    })
    expect(() => Machine.each(Path.from(Outer).items, Bare)).toThrow(
      /input of transition "Bare" is not a plain struct/,
    )
  })
})

describe('Machine.each addresses an element by Eq.is', () => {
  it.each(['Bump', 'BumpM'] as const)('%s matches a lone surrogate to U+FFFD', tag => {
    const state = outer(item('�', 1))
    const stepped = Result.getOrThrow(
      Machine.dispatch(app, state, { _tag: tag, input: { id: '\uD800' } }),
    )
    expect(stepped.emitted).toEqual([{ _tag: 'Saw', n: 1 }])
    expect(stepped.state).not.toBe(state)
  })
})

describe('Machine.each asks the guard only of the addressed element', () => {
  it.each(['Bump', 'BumpM'] as const)('%s on "a" ignores a guard refused on "b"', tag => {
    const state = started(Outer, outer(item('a', 1), item('b', Number.MAX_SAFE_INTEGER)))
    const stepped = Result.getOrThrow(
      Machine.dispatch(app, state, { _tag: tag, input: { id: 'a' } }),
    )
    expect(stepped.emitted).toEqual([{ _tag: 'Saw', n: 1 }])
    expect(Keyed.toArray(stepped.state.items)[1]).toBe(Keyed.toArray(state.items)[1])
  })
})

const Optional = Schema.Struct({ o: Schema.optionalKey(Schema.Number), k: Schema.Number })

const Drop = Transition.opaque({
  name: 'Drop',
  state: Optional,
  input: Schema.Struct({}),
  reads: () => [],
  writes: $ => [$.state.o],
  run: state => ({ k: state.k }),
})

describe('a step writes absence as absence', () => {
  it('an opaque step that deletes an optional key deletes it', () => {
    const stepped = Result.getOrThrow(Transition.run(Drop, { o: 5, k: 1 }, {}))
    expect(stepped).toEqual({ k: 1 })
    expect(Object.hasOwn(stepped, 'o')).toBe(false)
    const absent = started(Optional, { k: 1 })
    expect(Result.getOrThrow(Transition.run(Drop, absent, {}))).toBe(absent)
  })

  it('a copy of an absent optional key leaves it out, and the state as it was', () => {
    const Copy = Transition.make({
      state: Optional,
      input: Schema.Struct({}),
      apply: $ => [Transition.set($.state.o, $.state.o)],
    })
    const absent = started(Optional, { k: 1 })
    expect(Result.getOrThrow(Transition.run(Copy, absent, {}))).toBe(absent)
  })

  it('a patch writing null onto an absent optional key leaves it out', () => {
    const List = Schema.Struct({
      rows: Schema.Array(
        Schema.Struct({ id: Schema.String, o: Schema.optionalKey(Schema.Number) }),
      ),
    })
    const Clear = Transition.make({
      state: List,
      input: Schema.Struct({ id: Schema.String }),
      apply: $ => [Transition.patch($.state.rows, $.input.id, row => ({ o: row.o }))],
    })
    const state = started(List, { rows: [{ id: 'a' }] })
    expect(Result.getOrThrow(Transition.run(Clear, state, { id: 'a' }))).toBe(state)
  })

  it.each([5, null])('an opaque step deletes a key that may hold null, and held %s', o => {
    const Both = Schema.Struct({
      o: Schema.optionalKey(Schema.NullOr(Schema.Number)),
      k: Schema.Number,
    })
    const DropBoth = Transition.opaque({
      name: 'DropBoth',
      state: Both,
      input: Schema.Struct({}),
      reads: () => [],
      writes: $ => [$.state.o],
      run: ({ k }) => ({ k }),
    })
    const stepped = Result.getOrThrow(Transition.run(DropBoth, started(Both, { o, k: 1 }), {}))
    expect(Object.keys(stepped)).toEqual(['k'])
  })

  // A record's key has no Schema place of its own, so no hold plan says how its absence is held.
  it('null written onto a key a record does not hold leaves it out', () => {
    const Record = Schema.Record(Schema.String, Schema.NullOr(Schema.String))
    const Records = Schema.Struct({ one: Record, rows: Schema.Array(Record) })
    const none = Expr.lit<string | null>(null)
    const Clear = Transition.make({
      state: Records,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.set(state.one['x']!, none),
        Transition.patchWhere(
          state.rows,
          row => Eq.is(row['id']!, 'a'),
          () => ({ x: none }),
        ),
      ],
    })
    const state = started(Records, { one: {}, rows: [{ id: 'a' }] })
    expect(Result.getOrThrow(Transition.run(Clear, state, {}))).toBe(state)
  })

  it('an opaque child of Machine.each deletes the key of the addressed element', () => {
    const Element = Schema.Struct({ id: Schema.String, o: Schema.optionalKey(Schema.Number) })
    const Elements = Arr.keyed(Element, each => each.id)
    const OptionalList = Schema.Struct({ items: Elements })
    const DropChild = Machine.make({
      state: Element,
      transitions: {
        Drop: Transition.opaque({
          name: 'Drop',
          state: Element,
          input: Schema.Struct({}),
          reads: () => [],
          writes: $ => [$.state.o],
          run: state => ({ id: state.id }),
        }),
      },
    })
    const lifted = Machine.compose({
      state: OptionalList,
      transitions: {},
      children: { '': Machine.each(Path.from(OptionalList).items, DropChild) },
    })
    const stepped = Result.getOrThrow(
      Machine.dispatch(
        lifted,
        {
          items: Keyed.make(Elements, [
            { id: 'a', o: 1 },
            { id: 'b', o: 2 },
          ]),
        },
        { _tag: 'Drop', input: { id: 'a' } },
      ),
    )
    expect(Keyed.toArray(stepped.state.items)).toEqual([{ id: 'a' }, { id: 'b', o: 2 }])
    expect(Schema.is(OptionalList)(stepped.state)).toBe(true)
  })
})
