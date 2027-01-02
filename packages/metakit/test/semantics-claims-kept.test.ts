/**
 * Rule 19 for `docs/semantics.md` §8 (a kept value): one case per sentence that
 * claims something, named by the sentence. The three clauses of the law are held
 * on small concrete traces here; `kept-laws.test.ts` holds them over generated
 * ones. `pnpm mutate packages/metakit/test/semantics-claims-kept.mutations.ts`.
 */
import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Expr, Ord, Rec } from '@doeixd/metakit'
import { Text } from '@doeixd/metakit/domain'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Kept from '@doeixd/metakit/kept'
import * as Relation from '@doeixd/metakit/relation'
import { entriesOfTable } from '../src/keptPositions.js'
import { keptView } from './support/keptView.js'

const Item = Schema.Struct({
  id: Schema.String,
  n: Schema.Int,
  x: Schema.Number,
  tag: Schema.NullOr(Schema.String),
  flag: Schema.Boolean,
})
type Item = typeof Item.Type
const Items = Schema.Array(Item)
const item = (id: string, fields: Partial<Omit<Item, 'id'>> = {}): Item => ({
  id,
  n: 0,
  x: 0,
  tag: null,
  flag: false,
  ...fields,
})

const entries = (rows: ReadonlyArray<Item>) => rows.map(r => [r.id, r] as const)
const deltasOf = (before: ReadonlyArray<Item>, after: ReadonlyArray<Item>) =>
  Kept.diffTables(
    Kept.tableFromEntries('id', entries(before)),
    Kept.tableFromEntries('id', entries(after)),
  )
const valueOf = <A>(outcome: Kept.KeptOutcome<A>): A => {
  if (outcome._tag !== 'Value') throw new Error(`expected a value, got ${outcome._tag}`)
  return outcome.value
}
const reasonOf = <A>(outcome: Kept.KeptOutcome<A>) =>
  outcome._tag === 'Refused' ? outcome.refusal.reason : outcome._tag
const keysOf = <A>(outcome: Kept.KeptOutcome<ReadonlyArray<readonly [unknown, A]>>) =>
  valueOf(outcome).map(([key]) => key)

describe('the clauses of the law', () => {
  const nan = item('c', { x: Number.NaN })
  const a = item('a', { x: 1, n: 2, tag: 'q' })
  const b = item('b', { x: 2, n: 5, tag: 'q' })

  const Parent = Schema.Struct({ id: Schema.String, code: Schema.Number })
  const Child = Schema.Struct({ id: Schema.String, code: Schema.Number })
  const Children = Relation.define({
    name: 'Child.code',
    parent: Parent,
    child: Child,
    foreignKey: c => [c.code],
    parentKey: p => [p.code],
  })

  it('a kept operator answers what evaluateOperator answers, a refusal and its reason included, in the same order', () => {
    const op = Kept.sort(Item, [{ by: $ => $.x, direction: 'desc' }])
    let state = Kept.initOperator(Items, op, entries([a, b]))
    state = Kept.stepOperator(state, deltasOf([a, b], [a, b, nan])).state
    const kept = Kept.operatorEntries(state)
    expect(reasonOf(kept)).toBe('non-finite')
    expect(kept).toEqual(Kept.evaluateOperator(Items, op, entries([a, b, nan])))
    state = Kept.stepOperator(state, deltasOf([a, b, nan], [a, b])).state
    expect(keysOf(Kept.operatorEntries(state))).toEqual(['b', 'a'])
    expect(Kept.operatorEntries(state)).toEqual(Kept.evaluateOperator(Items, op, entries([a, b])))
  })

  it('a kept fold answers what evaluateFold answers, a refusal and its reason included', () => {
    const fold = Kept.min(Item, $ => $.x)
    let state = Kept.initFold(fold, entries([a, b]))
    state = Kept.stepFold(state, deltasOf([a, b], [a, b, nan]))
    expect(reasonOf(Kept.foldOutcome(state))).toBe('non-finite')
    expect(Kept.foldOutcome(state)).toEqual(Kept.evaluateFold(fold, [a, b, nan]))
    state = Kept.stepFold(state, deltasOf([a, b, nan], [a, b]))
    expect(Kept.foldOutcome(state)).toEqual(Kept.keptValue(Option.some(1)))
    expect(Kept.foldOutcome(state)).toEqual(Kept.evaluateFold(fold, [a, b]))
  })

  it('a kept join answers what evaluateJoin answers, a refusal and its reason included, in the same order', () => {
    const join = Kept.join<typeof Parent.Type, typeof Child.Type>(Children)
    const p2 = { id: 'p2', code: 2 }
    const p1 = { id: 'p1', code: 1 }
    const good = { id: 'k', code: 1 }
    const bad = { id: 'bad', code: Number.NaN }
    const parents = [p2, p1].map(p => [p.id, p] as const)
    let state = Kept.initJoin(join, parents, [['k', good]])
    state = Kept.stepJoin(state, [], [Kept.addedDelta('bad', bad)]).state
    expect(reasonOf(Kept.joinEntries(state))).toBe('non-finite')
    expect(Kept.joinEntries(state)).toEqual(
      Kept.evaluateJoin(join, parents, [
        ['k', good],
        ['bad', bad],
      ]),
    )
    state = Kept.stepJoin(state, [], [Kept.removedDelta('bad', bad)]).state
    expect(Kept.joinEntries(state)).toEqual(Kept.evaluateJoin(join, parents, [['k', good]]))
    expect(keysOf(Kept.joinEntries(state))).toEqual(['p2', 'p1'])
  })

  it('a kept pipeline answers what evaluatePipeline answers, a refusal and its reason included, in the same order', () => {
    const pipeline = Kept.pipe(
      Items,
      Kept.filter(Item, $ => Ord.gt($.n, 0)),
      Kept.sort(Item, [{ by: $ => $.x }]),
    )
    const pending = item('p', { n: 1, x: Number.POSITIVE_INFINITY })
    let state = Kept.initPipeline(pipeline, entries([b, a]))
    state = Kept.stepPipeline(state, deltasOf([b, a], [b, a, pending])).state
    expect(reasonOf(Kept.pipelineOutcome(state))).toBe('non-finite')
    expect(Kept.pipelineOutcome(state)).toEqual(
      Kept.evaluatePipeline(pipeline, entries([b, a, pending])),
    )
    state = Kept.stepPipeline(state, deltasOf([b, a, pending], [b, a])).state
    expect(keysOf(Kept.operatorEntries(state.stages[1]!))).toEqual(['a', 'b'])
    expect(Kept.pipelineOutcome(state)).toEqual(Kept.evaluatePipeline(pipeline, entries([b, a])))
  })

  it('clause 1: initOperator, initFold, initJoin and initPipeline give the state the operator keeps for those rows', () => {
    // Each state is then stepped by one change: a state that only reads right is not enough.
    const op = Kept.distinct(Item, $ => $.tag)
    const fold = Kept.min(Item, $ => $.x)
    const pipeline = Kept.pipe(
      Items,
      Kept.filter(Item, $ => Ord.gt($.n, 1)),
    )
    const rows = [a, b, item('z', { n: 9, x: -4, tag: 'z' })]
    const more = [...rows, item('y', { n: 7, x: -9, tag: 'y' })]
    const added = deltasOf(rows, more)
    expect(Kept.operatorEntries(Kept.initOperator(Items, op, entries(rows)))).toEqual(
      Kept.evaluateOperator(Items, op, entries(rows)),
    )
    expect(
      Kept.operatorEntries(
        Kept.stepOperator(Kept.initOperator(Items, op, entries(rows)), added).state,
      ),
    ).toEqual(Kept.evaluateOperator(Items, op, entries(more)))
    expect(Kept.foldOutcome(Kept.initFold(fold, entries(rows)))).toEqual(
      Kept.keptValue(Option.some(-4)),
    )
    expect(Kept.foldOutcome(Kept.stepFold(Kept.initFold(fold, entries(rows)), added))).toEqual(
      Kept.keptValue(Option.some(-9)),
    )
    const join = Kept.join<typeof Parent.Type, typeof Child.Type>(Children)
    const parents = [['p', { id: 'p', code: 1 }]] as const
    const kids = [['k', { id: 'k', code: 1 }]] as const
    const joined = Kept.initJoin(join, parents, kids)
    expect(Kept.joinEntries(joined)).toEqual(Kept.evaluateJoin(join, parents, kids))
    expect(valueOf(Kept.joinEntries(joined))[0]![1].children).toHaveLength(1)
    expect(Kept.pipelineOutcome(Kept.initPipeline(pipeline, entries(rows)))).toEqual(
      Kept.evaluatePipeline(pipeline, entries(rows)),
    )
    const stepped = Kept.stepPipeline(Kept.initPipeline(pipeline, entries(rows)), added).state
    expect(keysOf(Kept.operatorEntries(stepped.stages[0]!))).toEqual(['a', 'b', 'z', 'y'])
  })

  it('clause 2: after any changes, the kept state, auxiliary state included, equals the state initialised afresh from the final rows', () => {
    const first = [
      item('a', { n: 1, x: 5, tag: 'p' }),
      item('b', { n: 2, x: 3, tag: 'p' }),
      item('c', { n: 3, x: 7, tag: 'q' }),
    ]
    // The least value's row leaves, then a row of two behind one value, then a move, then an update.
    const second = [first[2]!, first[0]!]
    const third = [first[0]!, first[2]!]
    const fourth = [first[0]!, item('c', { n: 3, x: 1, tag: 'r' })]
    const trace = [first, second, third, fourth]
    const ops: ReadonlyArray<Kept.CollectionOp<Item, unknown>> = [
      Kept.sort(Item, [{ by: $ => $.n }]),
      Kept.distinct(Item, $ => $.tag),
      Kept.group(Item, $ => $.tag),
      Kept.group(Item, $ => $.tag, Kept.count()),
      Kept.filter(Item, $ => Ord.gt($.n, 1)),
    ]
    for (const op of ops) {
      let state = Kept.initOperator(Items, op, entries(first))
      for (let i = 1; i < trace.length; i++) {
        state = Kept.stepOperator(state, deltasOf(trace[i - 1]!, trace[i]!)).state
        expect(keptView(state)).toEqual(keptView(Kept.initOperator(Items, op, entries(trace[i]!))))
      }
    }
    // The index a least value needs after its row leaves.
    const min = Kept.min(Item, $ => $.x)
    let fold = Kept.initFold(min, entries(first))
    for (let i = 1; i < trace.length; i++) {
      fold = Kept.stepFold(fold, deltasOf(trace[i - 1]!, trace[i]!))
      expect(keptView(fold)).toEqual(keptView(Kept.initFold(min, entries(trace[i]!))))
      expect(Kept.foldOutcome(fold)).toEqual(Kept.evaluateFold(min, trace[i]!))
    }
  })

  it('clause 2 leaves out a pipeline marked with markUnknown, which is rebuilt from its source at its first read', () => {
    const pipeline = Kept.pipe(
      Items,
      Kept.filter(Item, $ => Ord.gt($.n, 1)),
    )
    let resumable = Kept.markUnknown(Kept.initPipeline(pipeline, entries([a, b])))
    const z = item('z', { n: 9 })
    resumable = Kept.stepResumable(resumable, [Kept.addedDelta('z', z)])
    const rows = [a, b, z]
    const first = Kept.readResumable(resumable, () => entries(rows))
    expect(first.rebuilt).toBe(true)
    expect(first.outcome).toEqual(Kept.evaluatePipeline(pipeline, entries(rows)))
    expect(Kept.readResumable(first.resumable, () => []).rebuilt).toBe(false)
  })

  it('clause 3: the change an operator gives, applied to its last output, is its new output, in order', () => {
    const ops: ReadonlyArray<Kept.CollectionOp<Item, unknown>> = [
      // The move of b before a is visible only in the keys when both project to false.
      Kept.map(Item, $ => $.flag),
      Kept.filter(Item, $ => Ord.gt($.n, 1)),
      Kept.sort(Item, [{ by: $ => $.n }]),
      Kept.distinct(Item, $ => $.n),
    ]
    const trace = [
      [item('a', { n: 3 }), item('b', { n: 2 })],
      [item('b', { n: 2 }), item('a', { n: 3 }), item('c', { n: 4 })],
      [item('b', { n: 5 }), item('c', { n: 4 })],
      [item('c', { n: 4 })],
    ]
    for (const op of ops) {
      let state = Kept.initOperator(Items, op, entries(trace[0]!))
      let shadow = Kept.tableFromEntries(
        'id',
        valueOf(Kept.operatorEntries(state)) as ReadonlyArray<readonly [string, unknown]>,
      )
      for (let i = 1; i < trace.length; i++) {
        const stepped = Kept.stepOperator(state, deltasOf(trace[i - 1]!, trace[i]!))
        state = stepped.state
        shadow = Kept.applyDeltas(shadow, stepped.deltas)
        const expected = valueOf(Kept.evaluateOperator(Items, op, entries(trace[i]!)))
        expect(entriesOfTable(shadow)).toEqual(expected)
      }
    }
  })

  it('where each operator of a pipeline keeps the law, the pipeline does, three operators deep', () => {
    const pipeline = Kept.pipe(
      Items,
      Kept.filter(Item, $ => Ord.gt($.n, 0)),
      Kept.sort(Item, [{ by: $ => $.x, direction: 'desc' }]),
      Kept.map(Item, $ => $.n),
    )
    const trace = [
      [item('a', { n: 1, x: 1 }), item('b', { n: 2, x: 2 }), item('c', { n: 0, x: 9 })],
      [item('b', { n: 2, x: 2 }), item('a', { n: 1, x: 1 }), item('c', { n: 4, x: 9 })],
      [item('a', { n: 1, x: 7 }), item('c', { n: 4, x: 9 })],
    ]
    let state = Kept.initPipeline(pipeline, entries(trace[0]!))
    let shadow = Kept.tableFromEntries(
      'id',
      valueOf(Kept.operatorEntries(state.stages[2]!)) as ReadonlyArray<readonly [string, unknown]>,
    )
    for (let i = 1; i < trace.length; i++) {
      const stepped = Kept.stepPipeline(state, deltasOf(trace[i - 1]!, trace[i]!))
      state = stepped.state
      shadow = Kept.applyDeltas(shadow, stepped.deltas)
      const expected = Kept.evaluatePipeline(pipeline, entries(trace[i]!))
      expect(Kept.pipelineOutcome(state)).toEqual(expected)
      expect(shadow.toArray()).toEqual(valueOf(expected))
      expect(keptView(state.stages)).toEqual(
        keptView(Kept.initPipeline(pipeline, entries(trace[i]!)).stages),
      )
    }
  })
})

describe('order', () => {
  it('filter and map keep the source order, not the order of the keys', () => {
    const rows = [item('b', { n: 2 }), item('a', { n: 3 }), item('c', { n: 4 })]
    const filter = Kept.filter(Item, $ => Ord.gt($.n, 1))
    const map = Kept.map(Item, $ => $.n)
    const head = rows.slice(0, 2)
    const kept = Kept.stepOperator(
      Kept.initOperator(Items, filter, entries(head)),
      deltasOf(head, rows),
    )
    const mapped = Kept.stepOperator(
      Kept.initOperator(Items, map, entries(head)),
      deltasOf(head, rows),
    )
    expect(keysOf(Kept.operatorEntries(kept.state))).toEqual(['b', 'a', 'c'])
    expect(keysOf(Kept.operatorEntries(mapped.state))).toEqual(['b', 'a', 'c'])
    expect(keysOf(Kept.evaluateOperator(Items, filter, entries(rows)))).toEqual(['b', 'a', 'c'])
    expect(keysOf(Kept.evaluateOperator(Items, map, entries(rows)))).toEqual(['b', 'a', 'c'])
  })

  it('join keeps the source order, the parents as the list holds them', () => {
    const Parent = Schema.Struct({ id: Schema.String, code: Schema.Int })
    const Child = Schema.Struct({ id: Schema.String, code: Schema.Int })
    const rel = Relation.define({
      name: 'Child.code',
      parent: Parent,
      child: Child,
      foreignKey: c => [c.code],
      parentKey: p => [p.code],
    })
    const join = Kept.join<typeof Parent.Type, typeof Child.Type>(rel)
    const parents = [
      ['p2', { id: 'p2', code: 1 }],
      ['p10', { id: 'p10', code: 2 }],
      ['p1', { id: 'p1', code: 3 }],
    ] as const
    const expected = ['p2', 'p10', 'p1']
    expect(keysOf(Kept.joinEntries(Kept.initJoin(join, parents, [])))).toEqual(expected)
    expect(keysOf(Kept.evaluateJoin(join, parents, []))).toEqual(expected)
  })

  const Line = Schema.Struct({ tenant: Text.wellFormed, bin: Schema.Int, qty: Schema.Int })
  type Line = typeof Line.Type
  const lines = Arr.keyed(
    Line,
    Key.by(each => [each.tenant, each.bin]),
  )
  const listed: ReadonlyArray<Line> = [
    { tenant: 'a', bin: 10, qty: 1 },
    { tenant: 'a', bin: 2, qty: 1 },
    { tenant: 'a', bin: 9, qty: 0 },
  ]
  const listEntries = Kept.diffTables(Keyed.make(lines, []), Keyed.make(lines, listed)).flatMap(d =>
    d._tag === 'Added' ? [[d.key, d.row] as const] : [],
  )
  const bins = (op: Kept.SortOp<Line>) => {
    const fresh = valueOf(Kept.evaluateOperator(lines, op, listEntries)).map(([, row]) => row.bin)
    const kept = valueOf(Kept.operatorEntries(Kept.initOperator(lines, op, listEntries))).map(
      ([, row]) => row.bin,
    )
    expect(kept).toEqual(fresh)
    return fresh
  }

  it('sort orders by its clauses, then the rows they tie by the key the source list declares, part by part by Key.order for Key.by', () => {
    expect(bins(Kept.sort(Line, [{ by: $ => $.qty }]))).toEqual([9, 2, 10])
    // Past a map that drops the key's fields, the key still orders the ties.
    const Qty = Schema.Struct({ qty: Schema.Int, bin: Schema.Int })
    const mapped = Kept.pipe(
      lines,
      Kept.map(Line, $ => Rec.make(Qty, { qty: $.qty, bin: $.bin })),
      Kept.sort(Qty, [{ by: $ => $.qty }]),
    )
    expect(Kept.evaluatePipeline(mapped, listEntries)).toEqual(
      Kept.keptValue([
        { qty: 0, bin: 9 },
        { qty: 1, bin: 2 },
        { qty: 1, bin: 10 },
      ]),
    )
  })

  it('sort ties as scalars where the source is a plain array, keyed as the host hands its rows in', () => {
    // A key the host hands in as a number is ordered as a number, not as text.
    const numbered = [10, 2, 33].map(n => [n, item(`r${n}`)] as const)
    expect(
      keysOf(Kept.evaluateOperator(Items, Kept.sort(Item, [{ by: $ => $.n }]), numbered)),
    ).toEqual([2, 10, 33])
  })

  const groupKeys = <K extends string | number | boolean | null>(
    op: Kept.GroupOp<Item, K, Kept.GroupBucket<K, Item>>,
    rows: ReadonlyArray<Item>,
  ) => {
    const kept = valueOf(Kept.operatorEntries(Kept.initOperator(Items, op, entries(rows))))
    expect(kept).toEqual(valueOf(Kept.evaluateOperator(Items, op, entries(rows))))
    return kept.map(([, bucket]) => bucket.key)
  }
  const tagged = (...tags: ReadonlyArray<string | null>) =>
    tags.map((tag, i) => item(`r${i}`, { tag }))

  it('group orders text by code point', () => {
    // U+1F600 is above U+FFFF by code point and below it as UTF-16 code units; "Z" is below "a".
    expect(
      groupKeys(
        Kept.group(Item, $ => $.tag),
        tagged('a', '\u{1F600}', '￿', 'Z'),
      ),
    ).toEqual(['Z', 'a', '￿', '\u{1F600}'])
  })

  it('group orders numbers by value, not by text', () => {
    expect(
      groupKeys(
        Kept.group(Item, $ => $.n),
        [10, 2, -1, 33].map((n, i) => item(`r${i}`, { n })),
      ),
    ).toEqual([-1, 2, 10, 33])
  })

  it('group orders false before true', () => {
    expect(
      groupKeys(
        Kept.group(Item, $ => $.flag),
        [true, false, true].map((flag, i) => item(`r${i}`, { flag })),
      ),
    ).toEqual([false, true])
  })

  it('group orders null first', () => {
    expect(
      groupKeys(
        Kept.group(Item, $ => $.tag),
        tagged('a', null, '', 'b'),
      ),
    ).toEqual([null, '', 'a', 'b'])
  })

  const distinctValues = <Out>(op: Kept.DistinctOp<Item, Out>, rows: ReadonlyArray<Item>) => {
    const kept = valueOf(Kept.operatorEntries(Kept.initOperator(Items, op, entries(rows))))
    expect(kept).toEqual(valueOf(Kept.evaluateOperator(Items, op, entries(rows))))
    return kept.map(([, value]) => value)
  }

  it('distinct orders text by code point, numbers by value, false before true and null first', () => {
    expect(
      distinctValues(
        Kept.distinct(Item, $ => $.tag),
        tagged('a', '\u{1F600}', '￿', null, 'Z'),
      ),
    ).toEqual([null, 'Z', 'a', '￿', '\u{1F600}'])
    expect(
      distinctValues(
        Kept.distinct(Item, $ => $.n),
        [10, 2, -1].map((n, i) => item(`r${i}`, { n })),
      ),
    ).toEqual([-1, 2, 10])
    expect(
      distinctValues(
        Kept.distinct(Item, $ => $.flag),
        [true, false].map((flag, i) => item(`r${i}`, { flag })),
      ),
    ).toEqual([false, true])
  })

  it('distinct orders a tuple part by part', () => {
    const op = Kept.distinct(Item, () => Expr.opaque({}, (row: Item) => [row.tag, row.n] as const))
    const rows = [
      item('a', { tag: 'x', n: 10 }),
      item('b', { tag: 'x', n: 2 }),
      item('c'),
      item('d', { tag: 'a', n: 99 }),
    ]
    expect(distinctValues(op, rows)).toEqual([
      [null, 0],
      ['a', 99],
      ['x', 2],
      ['x', 10],
    ])
  })

  it('distinct orders a record part by part, its fields in the order the projection builds them', () => {
    const rows = [
      item('a', { n: 9, tag: 'x' }),
      item('b', { n: 2, tag: 'x' }),
      item('c', { n: 5, tag: 'y' }),
    ]
    const same = Kept.distinct(Item, () =>
      Expr.opaque({}, (row: Item) => ({ tag: row.tag, n: row.n })),
    )
    expect(distinctValues(same, rows)).toEqual([
      { tag: 'x', n: 2 },
      { tag: 'x', n: 9 },
      { tag: 'y', n: 5 },
    ])
    // Field names compare before values: `{ a: 9 }` sorts before `{ b: 1 }`.
    const named = [item('a', { n: 1 }), item('b', { n: 9 }), item('c', { n: 5 })]
    const built = Kept.distinct(Item, () =>
      Expr.opaque({}, (row: Item) => (row.id === 'a' ? { b: row.n } : { a: row.n })),
    )
    expect(distinctValues(built, named)).toEqual([{ a: 5 }, { a: 9 }, { b: 1 }])
  })
})

describe('join', () => {
  const Room = Schema.Struct({
    id: Schema.String,
    tenant: Schema.NullOr(Schema.String),
    code: Schema.Unknown,
  })
  type Room = typeof Room.Type
  const Booking = Schema.Struct({
    id: Schema.String,
    tenant: Schema.NullOr(Schema.String),
    room: Schema.Unknown,
  })
  type Booking = typeof Booking.Type
  const Bookings = Relation.define({
    name: 'Booking.room',
    parent: Room,
    child: Booking,
    foreignKey: b => [b.tenant, b.room],
    parentKey: r => [r.tenant, r.code],
  })
  const join = Kept.join<Room, Booking>(Bookings)
  const room = (id: string, tenant: string | null, code: unknown): Room => ({ id, tenant, code })
  const booking = (id: string, tenant: string | null, r: unknown): Booking => ({
    id,
    tenant,
    room: r,
  })
  const held = (rooms: ReadonlyArray<Room>, bookings: ReadonlyArray<Booking>) => {
    const parents = rooms.map(r => [r.id, r] as const)
    const children = bookings.map(b => [b.id, b] as const)
    return {
      kept: Kept.joinEntries(Kept.initJoin(join, parents, children)),
      fresh: Kept.evaluateJoin(join, parents, children),
    }
  }
  const childrenOf = (rooms: ReadonlyArray<Room>, bookings: ReadonlyArray<Booking>) => {
    const { kept, fresh } = held(rooms, bookings)
    expect(kept).toEqual(fresh)
    return valueOf(kept).map(([, out]) => out.children.map(c => c.id))
  }

  it('join pairs a child with a parent where every part of the relation key is equal', () => {
    expect(
      childrenOf(
        [room('r', 'acme', 1)],
        [booking('both', 'acme', 1), booking('tenant', 'beta', 1), booking('code', 'acme', 2)],
      ),
    ).toEqual([['both']])
  })

  it('join never pairs a number with text', () => {
    expect(
      childrenOf([room('r', 'acme', 1)], [booking('text', 'acme', '1'), booking('num', 'acme', 1)]),
    ).toEqual([['num']])
  })

  it('join pairs a key with a null part with nothing, as SQL equality does, a null on both sides included', () => {
    expect(childrenOf([room('r', null, 1)], [booking('b', null, 1)])).toEqual([[]])
    expect(childrenOf([room('r', 'acme', null)], [booking('b', 'acme', null)])).toEqual([[]])
  })

  it('join refuses when a part refuses, before a null part decides', () => {
    const { kept, fresh } = held([room('r', 'acme', 1)], [booking('b', null, Number.NaN)])
    expect(reasonOf(kept)).toBe('non-finite')
    expect(reasonOf(fresh)).toBe('non-finite')
  })
})

describe('distinct', () => {
  const byN = Kept.distinct(Item, $ => $.n)
  const values = (state: Kept.OperatorState<Item, number>) =>
    valueOf(Kept.operatorEntries(state)).map(([, value]) => value)

  it('distinct keeps a value while at least one row projects to it', () => {
    const rows = [item('a', { n: 7 }), item('b', { n: 7 })]
    let state = Kept.initOperator(Items, byN, entries(rows))
    expect(values(state)).toEqual([7])
    state = Kept.stepOperator(state, deltasOf(rows, [rows[1]!])).state
    expect(values(state)).toEqual([7])
    state = Kept.stepOperator(state, deltasOf([rows[1]!], [])).state
    expect(values(state)).toEqual([])
  })

  it('distinct gives a change only when a value comes or goes: a second row with the same value gives none', () => {
    const first = [item('a', { n: 7 })]
    const both = [item('a', { n: 7 }), item('b', { n: 7 })]
    const added = Kept.stepOperator(Kept.initOperator(Items, byN, []), deltasOf([], first))
    expect(added.deltas.map(d => d._tag)).toEqual(['Added'])
    const second = Kept.stepOperator(added.state, deltasOf(first, both))
    expect(second.deltas).toEqual([])
    const dropped = Kept.stepOperator(second.state, deltasOf(both, [both[1]!]))
    expect(dropped.deltas).toEqual([])
    const last = Kept.stepOperator(dropped.state, deltasOf([both[1]!], []))
    expect(last.deltas.map(d => d._tag)).toEqual(['Removed'])
  })

  it('distinct gives no change for a row that changes and keeps its value, and one when its value changes', () => {
    const before = [item('a', { n: 7, x: 1 })]
    const after = [item('a', { n: 7, x: 2 })]
    const state = Kept.initOperator(Items, byN, entries(before))
    expect(Kept.stepOperator(state, deltasOf(before, after)).deltas).toEqual([])
    const changed = Kept.stepOperator(state, deltasOf(before, [item('a', { n: 8 })]))
    expect(changed.deltas.map(d => d._tag)).toEqual(['Removed', 'Added'])
  })

  const outcomeOf = <Out>(op: Kept.DistinctOp<Item, Out>, rows: ReadonlyArray<Item>) =>
    Kept.operatorOutcome(Kept.initOperator(Items, op, entries(rows)))

  it('distinct takes a scalar, or a tuple or record of scalars, as a value', () => {
    const rows = [item('a', { n: 1, tag: 'x' })]
    expect(
      outcomeOf(
        Kept.distinct(Item, $ => $.tag),
        rows,
      )._tag,
    ).toBe('Value')
    expect(
      outcomeOf(
        Kept.distinct(Item, () => Expr.opaque({}, (r: Item) => [r.tag, r.n] as const)),
        rows,
      )._tag,
    ).toBe('Value')
    expect(
      outcomeOf(
        Kept.distinct(Item, () => Expr.opaque({}, (r: Item) => ({ t: r.tag, n: r.n }))),
        rows,
      )._tag,
    ).toBe('Value')
  })

  it('distinct refuses anything else as a value', () => {
    const rows = [item('a')]
    expect(
      reasonOf(
        outcomeOf(
          Kept.distinct(Item, () => Expr.opaque({}, () => [[1]] as const)),
          rows,
        ),
      ),
    ).toBe('ill-typed')
    expect(
      reasonOf(
        outcomeOf(
          Kept.distinct(Item, () => Expr.opaque({}, () => ({ a: { b: 1 } }))),
          rows,
        ),
      ),
    ).toBe('ill-typed')
  })

  it('distinct refuses NaN, an infinity and text holding NUL', () => {
    const op = Kept.distinct(Item, () => Expr.opaque({}, (r: Item) => r.tag ?? r.x))
    const reason = (fields: Partial<Item>) => reasonOf(outcomeOf(op, [item('a', fields)]))
    expect(reason({ x: Number.NaN })).toBe('non-finite')
    // An opaque result screens infinities itself. A path reaches the distinct key check.
    const byNumber = Kept.distinct(Item, row => row.x)
    for (const x of [Infinity, -Infinity]) {
      expect(reasonOf(outcomeOf(byNumber, [item('a', { x })]))).toBe('non-finite')
    }
    expect(reason({ x: Number.POSITIVE_INFINITY })).toBe('non-finite')
    expect(reason({ x: Number.NEGATIVE_INFINITY })).toBe('non-finite')
    expect(reason({ tag: 'a\u0000b' })).toBe('unportable')
  })
})
