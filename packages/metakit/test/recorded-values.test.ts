/**
 * The values MetaKit marks for a reader (a `For` source, a reference, a table
 * of references, a carried reader, declared states) are believed for the
 * record of who made them, never for the mark (#958). A copy or a value
 * written by hand is refused, and what carries a reader is still what it was.
 */
import { Equal, Option, Result, Schema } from 'effect'
import { describe, expect, it, vi } from 'vitest'
import * as Kit from '@doeixd/metakit/kit'
import * as Machine from '@doeixd/metakit/machine'
import * as Operation from '@doeixd/metakit/operation'
import * as Relation from '../src/relation.js'
import { Arr, Eq, Expr, For, Num, Path, Transition } from '../src/index.js'
import { placementsOf } from '../src/machineMade.js'

const Row = Schema.Struct({ a: Schema.Int, b: Schema.Int })
type Row = typeof Row.Type
const row = Path.from(Row)
// cast: an untyped caller's value, which the types refuse
const untyped = (value: unknown): never => value as never
const always = () => Expr.lit(true)

/** A value written by hand with every property of `real`, hidden ones too, and `changes`. */
const byHand = (real: object, changes: object): never =>
  untyped(
    Object.defineProperties(Object.create(Object.getPrototypeOf(real)), {
      ...Object.getOwnPropertyDescriptors(real),
      ...Object.getOwnPropertyDescriptors(changes),
    }),
  )

describe('a source of For', () => {
  const refused = 'made by this copy of MetaKit'

  it('is one For made, not one that says it is', () => {
    const range = For.range(1, 3)
    const table = For.table('lines', [1, 2])
    const fields = For.fields(row)
    for (const real of [range, table, fields]) {
      const run = vi.fn(always)
      expect(() => For.count(byHand(real, {}), run)).toThrow(refused)
      expect(() => For.count(untyped({ ...real }), run)).toThrow(refused)
      expect(() => For.count(untyped(new Proxy(real, {})), run)).toThrow(refused)
      expect(run).not.toHaveBeenCalled()
    }
    expect(() => For.count(byHand(range, { start: 0.5 }), always)).toThrow(refused)
    expect(Expr.eval(For.count(range, always), {})).toBe(3)
    expect(Expr.eval(For.count(table, always), {})).toBe(2)
    expect(Expr.eval(For.count(fields, always), { a: 1, b: 2 })).toBe(2)
  })

  it('holds the list a table was given, not what the list became', () => {
    const list = [1, 2]
    const table = For.table('lines', list)
    list.push(3)
    expect(table.values).toEqual([1, 2])
    expect(Object.isFrozen(table.values)).toBe(true)
    expect(Expr.eval(For.count(table, always), {})).toBe(2)
  })
})

describe('a reference', () => {
  const Names = Kit.refs('owner', { a: 1, b: 2 })
  const forged = byHand(Names.a, { def: 9 })
  const heir: typeof Names.a = Object.create(Names.a, { def: { value: 9 } })

  it('is one Kit.refs made', () => {
    expect(Kit.isRef(Names.a)).toBe(true)
    for (const other of [forged, heir, { ...Names.a }, new Proxy(Names.a, {})]) {
      expect(Kit.isRef(other)).toBe(false)
      expect(Kit.has(Names, other)).toBe(false)
      expect(() => Kit.resolve(Names, untyped(other))).toThrow('is not a member')
    }
  })

  it('equals no value that has its parts, asked from either side', () => {
    for (const other of [forged, heir]) {
      expect(Equal.equals(Names.a, other)).toBe(false)
      expect(Equal.equals(other, Names.a)).toBe(false)
    }
    expect(Equal.equals(Names.a, Names.a)).toBe(true)
  })

  it('is looked up in a table Kit.table made, which answers what it was given', () => {
    const given = { ...Names }
    const table = Kit.table(given, [
      [Names.a, 'A'],
      [Names.b, 'B'],
    ])
    expect(Kit.lookup(table, Names.a)).toBe('A')
    for (const other of [byHand(table, {}), untyped({ ...table }), untyped({ refs: Names })])
      expect(() => Kit.lookup(other, untyped(Names.a))).toThrow(
        'the table is not one Kit.table of this copy of MetaKit made',
      )
    const Other = Kit.refs('owner', { a: 1 })
    Object.assign(given, { a: Other.a })
    expect(() => Kit.lookup(table, untyped(Other.a))).toThrow('is not a member')
    expect(Kit.lookup(table, Names.a)).toBe('A')
  })
})

describe('a carried reader', () => {
  const Slot = Kit.readerSlot<() => string>()('recorded/slot')
  const Second = Kit.readerSlot<() => string>()('recorded/second')
  const read = () => 'read'

  it('is one Kit.carry put there, under its own slot', () => {
    const real = Kit.carry({ a: 1 }, Slot, read)
    expect(Kit.readerOf(real, Slot)()).toBe('read')
    const cell: unknown = Reflect.get(real, Slot.symbol)
    for (const forged of [
      { [Slot.symbol]: read },
      { [Slot.symbol]: { symbol: Slot.symbol, reader: read } },
      { [Second.symbol]: cell },
    ]) {
      for (const slot of [Slot, Second]) {
        expect(Kit.hasReader(forged, slot)).toBe(false)
        expect(Kit.findReader(forged, slot)).toEqual(Option.none())
        expect(() => Kit.readerOf(untyped(forged), slot)).toThrow('does not carry')
      }
    }
  })

  it('leaves a term, a path, a transition and a source of For what they were', () => {
    const sum = Kit.carry(Num.add(row.a, row.b), Slot, read)
    expect(Expr.eval(sum, { a: 1, b: 2 })).toBe(3)
    expect(Expr.eval(Num.add(sum, 1), { a: 1, b: 2 })).toBe(4)
    expect(Kit.readerOf(sum, Slot)()).toBe('read')

    const path = Kit.carry(row, Slot, read)
    expect(Path.isPath(path)).toBe(true)
    expect(Expr.eval(path.a, { a: 1, b: 2 })).toBe(1)
    expect(Expr.eval(path, { a: 1, b: 2 })).toEqual({ a: 1, b: 2 })
    expect(Kit.readerOf(path, Slot)()).toBe('read')
    expect(Equal.equals(path, row)).toBe(true)
    const twice = Kit.carry(path, Second, () => 'second')
    expect(Kit.readerOf(twice, Slot)()).toBe('read')
    expect(Kit.readerOf(twice, Second)()).toBe('second')
    expect(Expr.eval(twice.b, { a: 1, b: 2 })).toBe(2)

    for (const source of [For.range(1, 3), For.table('t', [1, 2, 3])])
      expect(Expr.eval(For.count(Kit.carry(source, Slot, read), always), {})).toBe(3)
    expect(
      Expr.eval(For.count(Kit.carry(For.fields(row), Slot, read), always), { a: 1, b: 2 }),
    ).toBe(2)

    const Put = Transition.make({
      state: Row,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.a, 7)],
    })
    const put = Kit.carry(Put, Slot, read)
    expect(Result.getOrThrow(Transition.step(put, { a: 1, b: 2 }, {})).state.a).toBe(7)
  })

  it('does not open the element of a body that returned', () => {
    const kept: Array<Expr.Expr<never, unknown>> = []
    const List = Path.from(Schema.Struct({ rows: Schema.Array(Row) }))
    Arr.any(List.rows, each => {
      const carried = Kit.carry(each, Slot, read)
      kept.push(untyped(carried))
      return Eq.is(carried.a, 1)
    })
    expect(kept).toHaveLength(1)
    expect(() => Path.nodeOf(kept[0]!)).toThrow('a body that has returned')
  })

  it('leaves a machine and a lifted child what they were, with their placements', () => {
    const child = Machine.make({ state: Row, transitions: {} })
    const Parent = Schema.Struct({ row: Row })
    const lifted = Kit.carry(Machine.lift(Path.from(Parent).row, child), Slot, read)
    const composed = Machine.compose({ state: Parent, transitions: {}, children: { X: lifted } })
    const machine = Kit.carry(composed, Slot, read)
    expect(Machine.isMachine(machine)).toBe(true)
    expect(placementsOf(untyped(machine))).toHaveLength(1)
    const declared = Kit.carry(Machine.states({ On: {} }), Slot, read)
    expect(Machine.isMachine(Machine.make({ states: declared, transitions: () => ({}) }))).toBe(
      true,
    )
  })

  it('is refused by name on what is known by who it is, where a copy would not be it', () => {
    const Next = Operation.define({ id: 'recorded.next', args: [Schema.Int], returns: Schema.Int })
    const known = {
      ref: Kit.refs('owner', { a: 1 }).a,
      op: untyped(Reflect.get(Path.nodeOf(Num.add(1, 2)), 'op')),
      relation: Relation.make('rows', Row),
      node: Path.nodeOf(Num.add(1, 2)),
      table: Operation.implementations(
        'recorded',
        Operation.implement(Next, n => n + 1),
      ),
    }
    for (const [kind, value] of Object.entries(known))
      expect(() => Kit.carry(value, Slot, read), kind).toThrow(
        /carry\("recorded\/slot"\): .* a copy of it is another/,
      )
  })
})

describe('the states of a machine', () => {
  it('are lowered by what Machine.states gave, and no other function', () => {
    const real = Machine.states({ Idle: { n: Schema.Int } })
    const run = vi.fn(() => 'forged')
    const forged = Object.fromEntries(Reflect.ownKeys(real).map(key => [key, run]))
    const marked = { ...forged, [Symbol.for('metakit/Machine.states')]: run }
    for (const [key] of Object.entries(Object.getOwnPropertySymbols(real)))
      Object.assign(marked, { [Object.getOwnPropertySymbols(real)[Number(key)]!]: run })
    for (const states of [marked, { ...real }, byHand(real, {})])
      expect(() => Machine.make(untyped({ states, transitions: () => ({}) }))).toThrow(
        'the states are not what Machine.states of this copy of MetaKit gave',
      )
    expect(run).not.toHaveBeenCalled()
  })

  it('are the ones declared, not what the record became', () => {
    const Idle: Record<string, Schema.Top> = { n: Schema.Int }
    const spec = { Idle }
    const states = Machine.states(spec)
    Idle['late'] = Schema.String
    Object.assign(spec, { Late: {} })
    expect(states.spec).toEqual({ Idle: { n: Schema.Int } })
  })
})
