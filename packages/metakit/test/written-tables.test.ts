/**
 * Row 231: a keyed list's table is a value the incremental `Written` check may
 * trust only where its module made it and froze it whole, and the lowered
 * check reads a table by that module's functions, never by a method or a
 * field the value carries, and refuses a key two rows hold as the oracle does.
 * Each case is a probe of the second soundness review of rows 229 and 230.
 */
import { rmSync, writeFileSync } from 'node:fs'
import { testFolder } from './support/testFolder.js'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import { appendKeyed, keyed, rekeyed, remove, replace } from '@doeixd/metakit/lowered'
import { keyedStructured } from '@doeixd/metakit/lowered/observed'
import { checkOf } from '../src/checkOf.js'
import { assoc, type Change, changes, dissoc, hashOf, indexed } from '../src/keyedIndex.js'
import {
  entryAt,
  insertedAt,
  insertedAtOrd,
  KeyedTable,
  tableFromParts,
  partsOf,
  replacedAt,
  rowsNotIn,
  type Tree,
} from '../src/keyedTable.js'
import { written } from '../src/loweredWritten.js'
import { indexedBy } from '../src/loweredSelector.js'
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

/** Every object of an index, with each array a caller reads of it. */
const indexParts = (slot: unknown): ReadonlyArray<object> =>
  typeof slot !== 'object' || slot === null
    ? []
    : [
        slot,
        ...['keys', 'ords', 'kids'].flatMap(name => {
          const part: unknown = name in slot ? Reflect.get(slot, name) : undefined
          return Array.isArray(part) ? [part, ...part.flatMap(indexParts)] : []
        }),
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

/**
 * `before` as a step gives it: the copy the lowered check makes of it, which
 * holds its table as it is where its rows are copies already, so a later
 * step trusts what it trusts (row 240).
 */
const settled = (owners: Parameters<typeof written>[0], before: unknown): unknown => {
  if (before === undefined) return before
  const checked = written(owners, undefined, before, [])
  return checked.ok ? checked.state : before
}

const cartOwners: Parameters<typeof written>[0] = [
  [Option.getOrThrow(portableCheck(checkOf(Cart))), []],
]

/**
 * A table of `rows` a check has passed, whose rows it copied: a later check
 * takes each as it is and rebuilds no table, so its own reading of the keys
 * decides. A row no check has copied is copied, and the rebuild
 * (`tableOfRows`) refuses a key held twice before that reading is asked.
 */
const kept = (rows: ReadonlyArray<ReturnType<typeof line>>): KeyedTable => {
  const checked = written(cartOwners, undefined, { lines: keyed('id', rows), total: 0 }, [])
  if (!checked.ok) throw new Error('the check refused the rows')
  const lines: unknown = Reflect.get(Object(checked.state), 'lines')
  if (!(lines instanceof KeyedTable)) throw new Error('the check kept no table')
  return lines
}
const keptLine = (id: string, qty = 1) => entryAt(kept([line(id, qty)]), 0)[2]

/** Whether the lowered check of `Cart` refuses `after`, from `before` as a step gave it. */
const refuses = (before: unknown, after: unknown): boolean =>
  !written(cartOwners, settled(cartOwners, before), after, []).ok

/** The oracle's answer for a state holding a table: the list of its rows, which holds no key twice. */
const oracleRefuses = (lines: KeyedTable, total = 0): boolean => {
  // cast: the tables of these tests hold rows of `Line`, the malformed ones the Schema then refuses
  const read = Result.try(() =>
    Keyed.make(Lines, lines.toArray() as ReadonlyArray<ReturnType<typeof line>>),
  )
  return Result.isFailure(read) || Result.isFailure(checkerOf(Cart)({ lines: read.success, total }))
}

/** Rows of 70, so the tree has inner nodes. */
const many = Array.from({ length: 70 }, (_, i) => line(`id${i}`))

const expectTable = (value: unknown): KeyedTable => {
  if (!(value instanceof KeyedTable)) throw new Error('expected the write to keep its index')
  return value
}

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
    const written = expectTable(replace(made, 'id5', line('id5', 2)))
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
    // The plain walk refuses that one before the table is read; a value with a
    // prototype of its own is read as a table alone.
    const foreign = (tree: PropertyDescriptor) =>
      Object.defineProperty(Object.setPrototypeOf(marked(undefined), {}), 'tree', tree)
    const held = foreign({ value: leaf([line('a')]) })
    expect(refuses(before, { lines: held, total: 0 })).toBe(false)
    const lazy = foreign({ get: () => leaf([line('a')]) })
    expect(refuses(before, { lines: lazy, total: 0 })).toBe(true)
    // A tree that holds itself is no plain data.
    const cyclic: { leaf: boolean; kids: Array<unknown> } = { leaf: false, kids: [] }
    cyclic.kids.push(cyclic)
    expect(refuses(before, { lines: marked(cyclic), total: 0 })).toBe(true)
  })
})

describe('the lowered check refuses a key two rows hold, read from the rows (M1)', () => {
  const t0 = kept([line('a'), line('b')])
  const s0 = { lines: t0, total: 0 }

  it('a table built by hand around two rows of one key', () => {
    const tree = {
      leaf: true as const,
      ords: [0, 1],
      keys: ['a', 'b'],
      rows: [line('a'), line('a')],
      size: 2,
    }
    const forged = tableFromParts('id', t0.index, tree)
    expect(oracleRefuses(forged)).toBe(true)
    expect(refuses(undefined, { lines: forged, total: 0 })).toBe(true)
    expect(refuses(s0, { lines: forged, total: 0 })).toBe(true)
  })

  it('parts the module made from keys the rows do not hold: read by the rows, as the oracle reads them', () => {
    const swapped = tableFromParts('id', ...partsOf(['b', 'a'], [line('a'), line('b')]))
    expect(oracleRefuses(swapped)).toBe(false)
    expect(refuses(undefined, { lines: swapped, total: 0 })).toBe(false)
    const twice = tableFromParts('id', ...partsOf(['x', 'y'], [keptLine('a'), keptLine('a')]))
    expect(oracleRefuses(twice)).toBe(true)
    expect(refuses(undefined, { lines: twice, total: 0 })).toBe(true)
  })

  it('a write whose caller broke its precondition, from a table the check trusts', () => {
    expect(refuses(undefined, s0)).toBe(false)
    // A row of a key the table holds, added under that key.
    const added = tableFromParts('id', ...insertedAtOrd(t0, 9, 'a', keptLine('a', 2)))
    expect(oracleRefuses(added)).toBe(true)
    expect(refuses(s0, { lines: added, total: 0 })).toBe(true)
    // A row stored under its neighbour's key, whose own key another row holds.
    const renamed = tableFromParts('id', ...replacedAt(t0, 1, 'b', 'b', keptLine('a', 3)))
    expect(oracleRefuses(renamed)).toBe(true)
    expect(refuses(s0, { lines: renamed, total: 0 })).toBe(true)
    // One new row added twice under one key.
    const twice = keptLine('z')
    const doubled = tableFromParts(
      'id',
      ...insertedAtOrd(tableFromParts('id', ...insertedAtOrd(t0, 9, 'z', twice)), 10, 'z', twice),
    )
    expect(oracleRefuses(doubled)).toBe(true)
    expect(refuses(s0, { lines: doubled, total: 0 })).toBe(true)
  })

  it('a row of a key held twice, renumbered away from its place, is still found', () => {
    // Inserts at one place until an insert there numbers the row of key `a` again.
    const renumbersA = (table: KeyedTable): boolean => {
      let moved = false
      insertedAt(table, 1, 'a', keptLine('a', 2), key => {
        moved ||= key === 'a'
      })
      return moved
    }
    let crowded = kept([line('a'), line('b')])
    for (let i = 0; i < 200 && !renumbersA(crowded); i++) {
      crowded = tableFromParts('id', ...insertedAt(crowded, 1, `x${i}`, keptLine(`x${i}`)))
    }
    expect(renumbersA(crowded)).toBe(true)
    const before = { lines: crowded, total: 0 }
    expect(refuses(undefined, before)).toBe(false)
    const again = tableFromParts('id', ...insertedAt(crowded, 1, 'a', keptLine('a', 2)))
    expect(oracleRefuses(again)).toBe(true)
    expect(refuses(before, { lines: again, total: 0 })).toBe(true)
  })

  it('a table whose stored keys its rows do not hold is not trusted for its keys', () => {
    const stored = tableFromParts('id', ...partsOf(['x', 'y'], [keptLine('a'), keptLine('b')]))
    const before = { lines: stored, total: 0 }
    expect(refuses(undefined, before)).toBe(false)
    const added = tableFromParts('id', ...insertedAtOrd(stored, 9, 'a', keptLine('a', 2)))
    expect(oracleRefuses(added)).toBe(true)
    expect(refuses(before, { lines: added, total: 0 })).toBe(true)
  })
})

describe('a table is vouched for only where its module made its parts together', () => {
  it('a tree and an index of two tables, or an index built by hand, are not', () => {
    const one = keyed('id', [line('a')])
    const two = keyed('id', [line('b')])
    expect(readerOf(one)).not.toBeUndefined()
    expect(readerOf(tableFromParts('id', two.index, one.tree))).toBeUndefined()
    const byHand = { hash: 0, keys: ['a'], ords: [0] }
    expect(readerOf(tableFromParts('id', byHand, one.tree))).toBeUndefined()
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
    expect(written([[check, []]], undefined, { rows: made }, []).ok).toBe(true)
    const marked = {
      [TableId]: true,
      keyField: made.keyField,
      tree: { leaf: true, rows: [{ id: 1, n: 0 }] },
    }
    expect(written([[check, []]], undefined, { rows: marked }, []).ok).toBe(false)
  })
})

// Row 232: the third review's probes. A `Key.by` list's key is read by its declaration on the
// lowered side as in the interpreter, and a row object held at two places is a new row.
const ByRow = Schema.Struct({ id: Schema.Int, n: Schema.Int })
const ByRows = Arr.keyed(
  ByRow,
  Key.by((row: { id: Key.SelectedField<'id', number> }) => [row.id] as const),
)
const ByState = Schema.Struct({ rows: ByRows, x: Schema.Int })
const byCheck = Option.getOrThrow(portableCheck(checkOf(ByState)))
type PageRows = KeyedTable | ReadonlyArray<unknown>
const pageRows = (result: unknown): PageRows =>
  Array.isArray(result) ? result : expectTable(result)
const byRefuses = (before: unknown, rows: PageRows): boolean =>
  !written([[byCheck, []]], settled([[byCheck, []]], before), { rows, x: 0 }, []).ok
const byOracleRefuses = (rows: PageRows): boolean =>
  Result.isFailure(
    checkerOf(ByState)({ rows: rows instanceof KeyedTable ? Keyed.fromTable(rows) : rows, x: 0 }),
  )

describe('a Key.by list on the lowered side (row 232, H)', () => {
  const made = Keyed.make(ByRows, [
    { id: 1, n: 0 },
    { id: 2, n: 0 },
  ])
  const start = { rows: made, x: 0 }
  const selector = { tuple: ['id'] } as const
  const sources = [made, keyedStructured(selector, made.toArray())]
  const duplicateKey = expect.objectContaining({ reason: 'duplicate-key' })

  it("the lowered writers read a row's key by the declaration and keep it", () => {
    for (const source of sources) {
      const added = expectTable(appendKeyed(source, { id: 3, n: 5 }))
      if (source === made) {
        expect(byOracleRefuses(added)).toBe(false)
        expect(byRefuses(start, added)).toBe(false)
      }
      const [, held] = entryAt(source, 0)
      for (const result of [
        added,
        expectTable(replace(source, held, { id: 1, n: 9 })),
        remove(source, held),
        expectTable(rekeyed(source, [{ id: 4, n: 0 }])),
      ]) {
        expect(result.structured).toBe(source.structured)
        expect(indexedBy(result, selector)).toBe(true)
      }
    }
  })

  it('keeps both rows in a term but refuses a repeated key in storage', () => {
    const repeated = { id: 2, n: 1 }
    const rows = made.toArray()
    const duplicates = [repeated, rows[1]!]
    for (const source of sources) {
      const [, held] = entryAt(source, 0)
      for (const [term, expected, strict] of [
        [appendKeyed(source, repeated), [...rows, repeated], made.append(repeated)],
        [replace(source, held, repeated), duplicates, made.replace(held, repeated)],
        [rekeyed(source, duplicates), duplicates, made.rebuild(duplicates)],
      ] as const) {
        expect(term).toStrictEqual(expected)
        expect(strict).toEqual(duplicateKey)
        expect(byRefuses(start, pageRows(term))).toBe(true)
        expect(byOracleRefuses(pageRows(term))).toBe(true)
      }
    }
  })

  it('a table holding a key twice is refused, from before and whole', () => {
    // Stored under a key text no row reads: what the writers made before row 232.
    const forged = tableFromParts(
      made.keyField,
      ...insertedAtOrd(made, 9, 'stray', { id: 1, n: 5 }),
      made.structured,
    )
    expect(byOracleRefuses(forged)).toBe(true)
    expect(byRefuses(start, forged)).toBe(true)
    expect(byRefuses(undefined, forged)).toBe(true)
  })

  it('a table without the declaration, or with one Key.by did not make, is refused', () => {
    const page = keyed(made.keyField as never, [{ id: 1, n: 0 }] as never) as KeyedTable
    expect(byOracleRefuses(page)).toBe(true)
    expect(byRefuses(undefined, page)).toBe(true)
    // Two rows of key 1, held with a reading of the key that tells them apart.
    const twice = [
      { id: 1, n: 0 },
      { id: 1, n: 5 },
    ]
    const heldBy = (structured: KeyedTable['structured']) =>
      tableFromParts(made.keyField, ...partsOf(['p', 'q'], twice), structured)
    let count = 0
    const handMade = { ...made.structured!, rowKey: () => `k${count++}` }
    const byN = Keyed.make(
      Arr.keyed(
        ByRow,
        Key.by((row: { n: Key.SelectedField<'n', number> }) => [row.n] as const),
      ),
      [],
    ).structured
    for (const structured of [made.structured, handMade, byN]) {
      expect(byOracleRefuses(heldBy(structured))).toBe(true)
      expect(byRefuses(undefined, heldBy(structured))).toBe(true)
    }
  })

  it("a table holding another declaration's reading of one selection is refused (fail closed)", () => {
    // The plain check names a selection, not its declaration, so it reads keys by the table's: a
    // reading that refuses this row type refuses the list where the oracle, reading by its own, admits it.
    const byFlag = Keyed.make(
      Arr.keyed(
        Schema.Struct({ id: Schema.Boolean, n: Schema.Int }),
        Key.by((row: { id: Key.SelectedField<'id', boolean> }) => [row.id] as const),
      ),
      [],
    ).structured
    const swapped = tableFromParts(made.keyField, made.index, made.tree, byFlag)
    expect(byOracleRefuses(swapped)).toBe(false)
    expect(byRefuses(undefined, swapped)).toBe(true)
  })

  it('a compiled step refuses a state holding a key twice, as Transition.step does', async () => {
    const SetX = Transition.make({
      state: ByState,
      input: Schema.Struct({ x: Schema.Int }),
      apply: ({ state, input }) => [Transition.set(state.x, input.x)],
    })
    const compiled = Compile.transition(SetX)
    const folder = testFolder('.written-tables-')
    try {
      const file = join(folder, 'step.mjs')
      writeFileSync(file, Compile.source(compiled))
      const { default: lowered }: { readonly default: typeof compiled } = await import(
        pathToFileURL(file).href
      )
      const doubled = tableFromParts(
        made.keyField,
        ...insertedAtOrd(made, 9, 'stray', { id: 1, n: 5 }),
        made.structured,
      )
      const page = keyed(
        made.keyField as never,
        [
          { id: 1, n: 0, [made.keyField]: 'x' },
          { id: 1, n: 1, [made.keyField]: 'y' },
        ] as never,
      ) as KeyedTable
      for (const rows of [doubled, page]) {
        // cast: a forged state, which no type of the step admits, as a caller may hand one
        const before = { rows: Keyed.fromTable(rows), x: 0 } as never
        expect(lowered(before, { x: 3 }).ok).toBe(false)
        expect(Result.isSuccess(Transition.step(SetX, before, { x: 3 }))).toBe(false)
      }
      expect(lowered(start, { x: 3 }).ok).toBe(true)
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  })

  /** A write a page's lowered step or a caller could make of a `Key.by` list. */
  const pageWrite = (gen: () => number, list: KeyedTable): PageRows => {
    const pick = (n: number) => Math.floor(gen() * n)
    const row = { id: pick(6), n: pick(3) === 0 ? 0.5 : pick(3) }
    const at = list.size === 0 ? undefined : entryAt(list, pick(list.size))
    switch (pick(6)) {
      case 0:
        return pageRows(appendKeyed(list, row))
      case 1:
        return at === undefined ? list : replace(list, at[1], row)
      case 2:
        return at === undefined ? list : remove(list, at[1])
      case 3: {
        const result = rekeyed(
          list,
          list.toArray().filter(() => pick(3) > 0),
        )
        return pageRows(result)
      }
      case 4: {
        // A row stored under a key text no row reads, past the last row.
        const last = list.size === 0 ? 0 : entryAt(list, list.size - 1)[0] + 1
        return tableFromParts(
          list.keyField,
          ...insertedAtOrd(list, last, `stray${pick(3)}`, row),
          list.structured,
        )
      }
      default: {
        // The same row object again, under its own key, at another place.
        if (at === undefined) return list
        const last = entryAt(list, list.size - 1)[0] + 1
        return tableFromParts(
          list.keyField,
          ...insertedAtOrd(list, last, at[1], at[2]),
          list.structured,
        )
      }
    }
  }

  it.each([1, 2, 3, 4])(
    "the lowered check answers as the oracle over a page's writes, seed %i",
    seed => {
      let s = seed
      const gen = () => {
        s = (s + 0x6d2b79f5) | 0
        let t = Math.imul(s ^ (s >>> 15), 1 | s)
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
      }
      const disagreements: Array<string> = []
      let admitted = 0
      for (let run = 0; run < 20; run++) {
        let rows: KeyedTable = Keyed.make(
          ByRows,
          Array.from({ length: Math.floor(gen() * 40) }, (_, id) => ({ id: id + 10, n: 0 })),
        )
        for (let step = 0; step < 12; step++) {
          const next = pageWrite(gen, rows)
          const oracle = byOracleRefuses(next)
          const before = gen() < 0.25 ? undefined : { rows, x: 0 }
          if (byRefuses(before, next) !== oracle)
            disagreements.push(
              `${JSON.stringify(next instanceof KeyedTable ? next.toArray() : next)}: oracle refuses ${oracle}`,
            )
          if (!oracle) {
            admitted++
            rows = expectTable(next)
          }
        }
      }
      expect(disagreements).toEqual([])
      expect(admitted).toBeGreaterThan(40)
    },
  )
})

describe('a row object held at two places is a new row (row 232, M)', () => {
  it('the incremental check finds the second place and refuses the key held twice', () => {
    const t0 = kept([line('a'), line('b')])
    const [, , a] = entryAt(t0, 0)
    const doubled = tableFromParts('id', ...insertedAtOrd(t0, 9, 'a', a))
    expect(rowsNotIn(doubled, t0)).toBeUndefined()
    expect(oracleRefuses(doubled)).toBe(true)
    expect(refuses({ lines: t0, total: 0 }, { lines: doubled, total: 0 })).toBe(true)
    // In a tree of many leaves, the first place is in a leaf both tables share.
    const big = kept(many)
    const [, key, row] = entryAt(big, 0)
    const far = tableFromParts('id', ...insertedAtOrd(big, 1000, key, row))
    expect(rowsNotIn(far, big)).toBeUndefined()
    expect(refuses({ lines: big, total: 0 }, { lines: far, total: 0 })).toBe(true)
  })

  it('a row object moved to another place is a new row there', () => {
    const t0 = kept([line('a'), line('b'), line('c')])
    const [, key, row] = entryAt(t0, 1)
    // `b` leaves its place and is put before it.
    const moved = tableFromParts('id', ...insertedAtOrd(remove(t0, key), 0.5, key, row))
    expect(rowsNotIn(moved, t0)).toEqual([[key, row]])
  })

  it('a row left at its place under another key is not trusted for its key by the next step', () => {
    const t0 = kept([line('a'), line('b')])
    const [ord, key, row] = entryAt(t0, 0)
    // The row of `a` stays where it was, stored under `z`, which its own key does not read.
    const renamed = tableFromParts('id', ...replacedAt(t0, ord, key, 'z', row))
    expect(rowsNotIn(renamed, t0)).toEqual([['z', row]])
    expect(refuses({ lines: t0, total: 0 }, { lines: renamed, total: 0 })).toBe(false)
    const again = tableFromParts('id', ...insertedAtOrd(renamed, 9, 'a', keptLine('a', 2)))
    expect(oracleRefuses(again)).toBe(true)
    expect(refuses({ lines: renamed, total: 0 }, { lines: again, total: 0 })).toBe(true)
  })

  it('a table whose index lost a key is not trusted for its keys by the next step', () => {
    const t0 = kept([line('a'), line('b')])
    const [ord, key, row] = entryAt(t0, 0)
    // The index drops `b` while the tree keeps its row: rows unchanged, keys no longer found.
    const lost = tableFromParts('id', ...replacedAt(t0, ord, 'b', key, row))
    expect(rowsNotIn(lost, t0)).toBeUndefined()
    expect(refuses({ lines: t0, total: 0 }, { lines: lost, total: 0 })).toBe(false)
    const again = tableFromParts('id', ...insertedAtOrd(lost, 9, 'b', keptLine('b', 2)))
    expect(oracleRefuses(again)).toBe(true)
    expect(refuses({ lines: lost, total: 0 }, { lines: again, total: 0 })).toBe(true)
  })
})

describe('a write to a table built by hand is not vouched for (row 232)', () => {
  it('its result shares a node a caller keeps, so it is checked wherever it occurs', () => {
    const made = keyed('id', many)
    // A tree whose first leaf is a plain object the caller keeps and can change.
    const kept = nodes(made.tree).find(node => node.leaf)!
    const loose = {
      leaf: true as const,
      ords: [...kept.ords],
      keys: [...kept.keys],
      rows: [...kept.rows],
      size: kept.size,
    }
    const root = made.tree
    if (root.leaf) throw new Error('a tree of 70 rows has inner nodes')
    const tree = {
      leaf: false as const,
      mins: [...root.mins],
      kids: [loose, ...root.kids.slice(1)],
      size: root.size,
    }
    // Its constructor reaches any page through a table it holds, with no import.
    const forged: KeyedTable = Reflect.construct(made.constructor, ['id', made.index, tree])
    const written = expectTable(replace(forged, 'id60', line('id60', 2)))
    expect(readerOf(written)).toBeUndefined()
    const state = { lines: written, total: 0 }
    expect(refuses(undefined, state)).toBe(false)
    // Read as plain data, its arrays were frozen as the check read them; trusted, they were not.
    Reflect.set(loose.rows, 0, bad)
    expect(refuses(state, { lines: written, total: 1 })).toBe(oracleRefuses(written))
  })

  it('nor is a write to a table whose index a caller keeps', () => {
    const made = keyed('id', many)
    // The same index, copied into plain objects the caller keeps.
    // Each node's fields as a caller reads them, its arrays included.
    const thaw = (slot: unknown): unknown => {
      if (typeof slot !== 'object' || slot === null) return slot
      const fields = ['hash', 'keys', 'ords', 'bitmap', 'kids'].filter(name => name in slot)
      return Object.fromEntries(
        fields.map(name => {
          const part: unknown = Reflect.get(slot, name)
          return [name, Array.isArray(part) ? part.map(thaw) : part]
        }),
      )
    }
    const forged: KeyedTable = Reflect.construct(made.constructor, [
      'id',
      thaw(made.index),
      made.tree,
    ])
    expect(readerOf(replace(forged, 'id60', line('id60', 2)))).toBeUndefined()
  })
})

describe("the keys one index moved from another's (row 232, performance)", () => {
  it.each([1, 2, 3])('are the keys whose order keys differ, seed %i', seed => {
    let s = seed
    const pick = (n: number) => {
      s = (Math.imul(s, 1103515245) + 12345) | 0
      return ((s >>> 8) & 0xffff) % n
    }
    for (let run = 0; run < 40; run++) {
      // Indexes of several shapes: a lone bucket, a branch, deep ones; each write shares the rest.
      const size = [1, 2, 5, 70, 400][run % 5]!
      const then = new Map<string, number>(Array.from({ length: size }, (_, i) => [`k${i}`, i]))
      let before = indexed([...then.keys()])
      const earlier = before
      const now = new Map(then)
      for (let write = 0; write < 1 + pick(4); write++) {
        const key = `k${pick(size + 3)}`
        if (pick(3) === 0) {
          before = dissoc(before, hashOf(key), key, 0)
          now.delete(key)
        } else {
          const ord = pick(1000)
          before = assoc(before, hashOf(key), key, ord, 0)
          now.set(key, ord)
        }
      }
      const expected = [
        ...[...now].flatMap(([key, ord]) =>
          then.get(key) === ord ? [] : [[key, ord, then.get(key)]],
        ),
        ...[...then].flatMap(([key, ord]) => (now.has(key) ? [] : [[key, undefined, ord]])),
      ]
      const found: Array<Change> = []
      changes(before, earlier, found)
      const order = (list: ReadonlyArray<ReadonlyArray<unknown>>) =>
        [...list].map(each => JSON.stringify(each)).sort()
      expect(order(found.map(({ key, now, then }) => [key, now, then]))).toEqual(order(expected))
      // A rebuilt index shares no node with the other, and answers alike.
      const rebuilt: Array<Change> = []
      changes(indexed([...then.keys()]), earlier, rebuilt)
      expect(rebuilt).toEqual([])
    }
  })
})

describe('a table holds each order key once, and a write is read place by place (row 233, H1)', () => {
  /** The table with a second row of key `key` placed at the order key of the row at `index`. */
  const doubledAt = (table: KeyedTable, index: number, qty: number): KeyedTable => {
    const [ord, key] = entryAt(table, index)
    return tableFromParts('id', ...insertedAtOrd(table, ord, key, keptLine(String(key), qty)))
  }

  it.each([
    ['two rows, at the first', 2, 0],
    ['70 rows, at the last', 70, 69],
    // Inserted at slot 15 of a full leaf, which splits between the two rows of one order key.
    ['70 rows, across the leaves a split makes', 70, 15],
  ])('a row added at the order key of the row holding its key: %s', (_, size, index) => {
    const t0 = keyed('id', many.slice(0, size))
    const s0 = { lines: t0, total: 0 }
    expect(refuses(undefined, s0)).toBe(false)
    const doubled = doubledAt(t0, index, 5)
    expect(rowsNotIn(doubled, t0)).toBeUndefined()
    expect(oracleRefuses(doubled)).toBe(true)
    expect(refuses(s0, { lines: doubled, total: 0 })).toBe(true)
    // Refused, it is not remembered as passing: checked again whole, it is refused again.
    expect(refuses(undefined, { lines: doubled, total: 0 })).toBe(true)
  })

  it('a table holding one order key under two keys is not trusted for its keys by the next step', () => {
    const big = kept(many)
    const [ord] = entryAt(big, 0)
    const shared = tableFromParts('id', ...insertedAtOrd(big, ord, 'z', keptLine('z')))
    const before = { lines: shared, total: 0 }
    // Its keys are distinct, so it passes; its order keys are not.
    expect(oracleRefuses(shared)).toBe(false)
    expect(refuses(undefined, before)).toBe(false)
    // `id0` again, past the last row: its old place, under the order key `z` holds too, is a leaf away.
    const again = tableFromParts('id', ...insertedAtOrd(shared, 1000, 'id0', keptLine('id0', 2)))
    expect(oracleRefuses(again)).toBe(true)
    expect(refuses(before, { lines: again, total: 0 })).toBe(true)
  })

  it('a row a write placed past the last order key of its leaf is read', () => {
    const t0 = kept([line('a'), line('b')])
    const s0 = { lines: t0, total: 0 }
    expect(refuses(undefined, s0)).toBe(false)
    // An order key no row holds: the leaf gains a row and a key, but no order key.
    const overrun = tableFromParts('id', ...replacedAt(t0, 99, 'b', 'b', bad))
    expect(oracleRefuses(overrun)).toBe(true)
    expect(rowsNotIn(overrun, t0)).toBeUndefined()
    expect(refuses(s0, { lines: overrun, total: 0 })).toBe(true)
  })
})

describe('a node of a table is made only by its module (row 233)', () => {
  it('a node rebuilt through its constructor, around arrays its caller keeps, is refused', () => {
    const made = keyed('id', many)
    const leaf = nodes(made.tree).find(node => node.leaf)!
    const inner = made.tree
    expect(() => Reflect.construct(leaf.constructor, [[0], ['a'], [line('a')]])).toThrow(TypeError)
    expect(() => Reflect.construct(inner.constructor, [[0], [leaf], 1])).toThrow(TypeError)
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
