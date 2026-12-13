/**
 * Row 231: a keyed list's table is a value the incremental `Written` check may
 * trust only where its module made it and froze it whole, and the lowered
 * check reads a table by that module's functions, never by a method or a
 * field the value carries, and refuses a key two rows hold as the oracle does.
 * Each case is a probe of the second soundness review of rows 229 and 230.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Transition } from '@doeixd/metakit'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import { keyed, replace } from '@doeixd/metakit/lowered'
import { checkOf } from '../src/checkOf.js'
import {
  insertedAt,
  insertedAtOrd,
  KeyedTable,
  partsOf,
  replacedAt,
  type Tree,
} from '../src/keyedTable.js'
import { written } from '../src/loweredWritten.js'
import { readerOf, TableId } from '../src/loweredTable.js'
import { portableCheck } from '../src/valueCheck.js'
import { checkerOf } from '../src/wholeCheck.js'

const Positive = Schema.Int.check(Schema.isGreaterThan(0))
const Line = Schema.Struct({ id: Schema.String, qty: Positive })
const Lines = Arr.keyed(Line, each => each.id)
const Cart = Schema.Struct({ lines: Lines, total: Schema.Int })

const line = (id: string, qty = 1) => ({ id, qty })
const bad = line('a', -1)

const SetTotal = Transition.make({
  state: Cart,
  input: Schema.Struct({ b: Schema.Int }),
  apply: ({ state, input }) => [Transition.set(state.total, input.b)],
})
const SetQty = Transition.make({
  state: Cart,
  input: Schema.Struct({ id: Schema.String, qty: Schema.Int }),
  apply: ({ state, input }) => [
    Transition.patch(state.lines, input.id, () => ({ qty: input.qty })),
  ],
})

/** Every node of a tree, the tree first. */
const nodes = (tree: Tree): ReadonlyArray<Tree> =>
  tree.leaf ? [tree] : [tree, ...tree.kids.flatMap(nodes)]

/** Every object of an index, read as plain data. */
const indexParts = (slot: unknown): ReadonlyArray<object> =>
  typeof slot !== 'object' || slot === null
    ? []
    : [
        slot,
        ...Object.values(slot).flatMap(part =>
          Array.isArray(part) ? [part, ...part.flatMap(indexParts)] : [],
        ),
      ]

/** Whether a table, every node of its tree with its arrays, and its index are frozen. */
const frozenWhole = (table: KeyedTable): boolean =>
  Object.isFrozen(table) &&
  nodes(table.tree).every(
    node =>
      Object.isFrozen(node) &&
      (node.leaf
        ? [node.ords, node.keys, node.rows].every(Object.isFrozen)
        : [node.mins, node.kids].every(Object.isFrozen)),
  ) &&
  indexParts(table.index).every(Object.isFrozen)

/** Whether the lowered check of `Cart` refuses `after`, from `before`. */
const refuses = (before: unknown, after: unknown): boolean =>
  written([[Option.getOrThrow(portableCheck(checkOf(Cart))), []]], before, after, []) !== undefined

/** The oracle's answer for a state holding a table, read as a `Keyed` list. */
const oracleRefuses = (lines: KeyedTable, total = 0): boolean =>
  Result.isFailure(checkerOf(Cart)({ lines: Keyed.fromTable(lines), total }))

/** Rows of 70, so the tree has inner nodes. */
const many = Array.from({ length: 70 }, (_, i) => line(`id${i}`))

describe("a keyed list's table is frozen whole when made (H1, H2)", () => {
  it('a list a step left cannot have a row of its tree replaced, and its reads agree', () => {
    const first = Transition.step(SetTotal, { lines: Keyed.make(Lines, many), total: 0 }, { b: 1 })
    if (Result.isFailure(first)) throw new Error('the first step was refused')
    const second = Transition.step(SetQty, first.success.state, { id: 'id3', qty: 2 })
    if (Result.isFailure(second)) throw new Error('the second step was refused')
    for (const held of [first.success.state.lines, second.success.state.lines]) {
      expect(frozenWhole(held)).toBe(true)
      const leaf = nodes(held.tree).find(node => node.leaf)
      expect(leaf !== undefined && Reflect.set(leaf.rows, 0, bad)).toBe(false)
      expect(Keyed.get(held, 'id0')).toEqual(Option.some(line('id0')))
    }
    const third = Transition.step(SetTotal, second.success.state, { b: 7 })
    expect(Result.isSuccess(third)).toBe(true)
    if (Result.isSuccess(third))
      expect(Result.isSuccess(checkerOf(Cart)(third.success.state))).toBe(true)
  })

  it("a page's table, and each table a write makes of it, is frozen whole", () => {
    const made = keyed('id', many)
    const written = replace(made, 'id5', line('id5', 2))
    for (const table of [made, written]) {
      expect(frozenWhole(table)).toBe(true)
      expect(Reflect.set(nodes(table.tree)[0]!, 'size', 0)).toBe(false)
    }
  })
})

describe('the lowered check reads a table by its module, never by what it carries (H3)', () => {
  it('a table whose methods and fields lie is read by the rows its parts hold', () => {
    const good = keyed('id', [line('a')])
    const badTable = keyed('id', [bad])
    const before = { lines: good, total: 0 }
    expect(refuses(undefined, before)).toBe(false)
    const lying = new Proxy(badTable, {
      get: (target, key) =>
        key === 'toArray'
          ? () => good.toArray()
          : key === 'since'
            ? () => []
            : Reflect.get(target, key),
    })
    expect(refuses(before, { lines: lying, total: 0 })).toBe(true)
    expect(() => Object.defineProperty(badTable, 'since', { value: () => [] })).toThrow(TypeError)
  })

  it('a value carrying the shared mark is read as plain data, and one that is not is refused', () => {
    const before = { lines: keyed('id', [line('a')]), total: 0 }
    const marked = (tree: unknown) => ({ [TableId]: true, keyField: 'id', index: undefined, tree })
    const leaf = (rows: ReadonlyArray<unknown>) => ({ leaf: true, rows })
    expect(refuses(before, { lines: marked(leaf([line('a')])), total: 0 })).toBe(false)
    expect(refuses(before, { lines: marked(leaf([bad])), total: 0 })).toBe(true)
    const accessor = Object.defineProperty({ leaf: true }, 'rows', { get: () => [line('a')] })
    expect(refuses(before, { lines: marked(accessor), total: 0 })).toBe(true)
    // A tree that holds itself is no plain data.
    const cyclic: { leaf: boolean; kids: Array<unknown> } = { leaf: false, kids: [] }
    cyclic.kids.push(cyclic)
    expect(refuses(before, { lines: marked(cyclic), total: 0 })).toBe(true)
  })
})

describe('the lowered check refuses a key two rows hold, read from the rows (M1)', () => {
  const t0 = keyed('id', [line('a'), line('b')])
  const s0 = { lines: t0, total: 0 }

  it('a table built by hand around two rows of one key', () => {
    const tree = {
      leaf: true as const,
      ords: [0, 1],
      keys: ['a', 'b'],
      rows: [line('a'), line('a')],
      size: 2,
    }
    const forged = new KeyedTable('id', t0.index, tree)
    expect(oracleRefuses(forged)).toBe(true)
    expect(refuses(undefined, { lines: forged, total: 0 })).toBe(true)
    expect(refuses(s0, { lines: forged, total: 0 })).toBe(true)
  })

  it('parts the module made from keys the rows do not hold: read by the rows, as the oracle reads them', () => {
    const swapped = new KeyedTable('id', ...partsOf(['b', 'a'], [line('a'), line('b')]))
    expect(oracleRefuses(swapped)).toBe(false)
    expect(refuses(undefined, { lines: swapped, total: 0 })).toBe(false)
    const twice = new KeyedTable('id', ...partsOf(['x', 'y'], [line('a'), line('a')]))
    expect(oracleRefuses(twice)).toBe(true)
    expect(refuses(undefined, { lines: twice, total: 0 })).toBe(true)
  })

  it('a write whose caller broke its precondition, from a table the check trusts', () => {
    expect(refuses(undefined, s0)).toBe(false)
    // A row of a key the table holds, added under that key.
    const added = new KeyedTable('id', ...insertedAtOrd(t0, 9, 'a', line('a', 2)))
    expect(oracleRefuses(added)).toBe(true)
    expect(refuses(s0, { lines: added, total: 0 })).toBe(true)
    // A row stored under its neighbour's key, whose own key another row holds.
    const renamed = new KeyedTable('id', ...replacedAt(t0, 1, 'b', 'b', line('a', 3)))
    expect(oracleRefuses(renamed)).toBe(true)
    expect(refuses(s0, { lines: renamed, total: 0 })).toBe(true)
    // One new row added twice under one key.
    const twice = line('z')
    const doubled = new KeyedTable(
      'id',
      ...insertedAtOrd(new KeyedTable('id', ...insertedAtOrd(t0, 9, 'z', twice)), 10, 'z', twice),
    )
    expect(oracleRefuses(doubled)).toBe(true)
    expect(refuses(s0, { lines: doubled, total: 0 })).toBe(true)
  })

  it('a row of a key held twice, renumbered away from its place, is still found', () => {
    // Inserts at one place until an insert there numbers the row of key `a` again.
    const renumbersA = (table: KeyedTable): boolean => {
      let moved = false
      insertedAt(table, 1, 'a', line('a', 2), key => {
        moved ||= key === 'a'
      })
      return moved
    }
    let crowded = keyed('id', [line('a'), line('b')])
    for (let i = 0; i < 200 && !renumbersA(crowded); i++) {
      crowded = new KeyedTable('id', ...insertedAt(crowded, 1, `x${i}`, line(`x${i}`)))
    }
    expect(renumbersA(crowded)).toBe(true)
    const before = { lines: crowded, total: 0 }
    expect(refuses(undefined, before)).toBe(false)
    const again = new KeyedTable('id', ...insertedAt(crowded, 1, 'a', line('a', 2)))
    expect(oracleRefuses(again)).toBe(true)
    expect(refuses(before, { lines: again, total: 0 })).toBe(true)
  })

  it('a table whose stored keys its rows do not hold is not trusted for its keys', () => {
    const stored = new KeyedTable('id', ...partsOf(['x', 'y'], [line('a'), line('b')]))
    const before = { lines: stored, total: 0 }
    expect(refuses(undefined, before)).toBe(false)
    const added = new KeyedTable('id', ...insertedAtOrd(stored, 9, 'a', line('a', 2)))
    expect(oracleRefuses(added)).toBe(true)
    expect(refuses(before, { lines: added, total: 0 })).toBe(true)
  })
})

describe('a table is vouched for only where its module made its parts together', () => {
  it('a tree and an index of two tables, or an index built by hand, are not', () => {
    const one = keyed('id', [line('a')])
    const two = keyed('id', [line('b')])
    expect(readerOf(one)).not.toBeUndefined()
    expect(readerOf(new KeyedTable('id', two.index, one.tree))).toBeUndefined()
    const byHand = { hash: 0, keys: ['a'], ords: [0] }
    expect(readerOf(new KeyedTable('id', byHand, one.tree))).toBeUndefined()
  })
})

describe('a key a plain check cannot read', () => {
  it('a Key.by list is admitted only in a table its module made', () => {
    const Row = Schema.Struct({ id: Schema.Int, n: Schema.Int })
    const Rows = Arr.keyed(
      Row,
      Key.by((row: { id: Key.SelectedField<'id', number> }) => [row.id] as const),
    )
    const State = Schema.Struct({ rows: Rows })
    const check = Option.getOrThrow(portableCheck(checkOf(State)))
    const made = Keyed.make(Rows, [{ id: 1, n: 0 }])
    expect(written([[check, []]], undefined, { rows: made }, [])).toBeUndefined()
    const marked = {
      [TableId]: true,
      keyField: made.keyField,
      tree: { leaf: true, rows: [{ id: 1, n: 0 }] },
    }
    expect(written([[check, []]], undefined, { rows: marked }, [])).not.toBeUndefined()
  })
})

describe('a check is pure (M2)', () => {
  it('a filter that reads state outside the value is answered from the first read of it, as the rule allows', () => {
    // The rule (row 231): a filter's answer depends only on its input; one that does not is outside it.
    const allowed = new Set(['x'])
    const Tag = Schema.String.check(
      Schema.makeFilter(s => (allowed.has(s) ? undefined : 'not allowed')),
    )
    const State = Schema.Struct({ inner: Schema.Struct({ tag: Tag }), b: Schema.Int })
    const SetB = Transition.make({
      state: State,
      input: Schema.Struct({ b: Schema.Int }),
      apply: ({ state, input }) => [Transition.set(state.b, input.b)],
    })
    const first = Transition.step(SetB, { inner: { tag: 'x' }, b: 0 }, { b: 1 })
    if (Result.isFailure(first)) throw new Error('the first step was refused')
    allowed.delete('x')
    expect(Result.isSuccess(Transition.step(SetB, first.success.state, { b: 2 }))).toBe(true)
  })
})
