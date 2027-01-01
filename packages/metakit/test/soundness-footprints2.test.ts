/**
 * Regression tests for the second footprint soundness pass (2026-12-06).
 * `pnpm mutate packages/metakit/test/soundness-footprints2.mutations.ts`.
 */
import { rmSync, writeFileSync } from 'node:fs'
import { testFolder } from './support/testFolder.js'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Option, Result, Schema } from 'effect'
import { afterAll, describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Num, Opt, Path, Rec, Transition, Verdict } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import { Text } from '@doeixd/metakit/domain'
import * as Graph from '@doeixd/metakit/graph'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Lowered from '@doeixd/metakit/lowered'
import * as LoweredObserved from '@doeixd/metakit/lowered/observed'
import * as Machine from '@doeixd/metakit/machine'
import * as Node from '@doeixd/metakit/node'
import * as Pairs from '@doeixd/metakit/pairs'
import * as Relation from '@doeixd/metakit/relation'
import * as Sets from '@doeixd/metakit/sets'
import * as LoweredStructured from '../src/loweredStructured.js'
import { moveOp } from '../src/ops/arrOps.js'
import { wrap } from '../src/ops/core.js'
import { evalNode } from '../src/ops/eval.js'
import { residualSettled } from '../src/residualJudge.js'
import { readsAt, writesAt } from './footprintRoots.js'
import { drawBelow } from './support/keys.js'

const folder = testFolder('.lowered-soundness-fp2-')
afterAll(() => rmSync(folder, { recursive: true, force: true }))

let written = 0
const printed = async <F extends (...args: never) => unknown>(
  compiled: F,
): Promise<{ readonly fn: F; readonly source: string }> => {
  const source = Compile.source(compiled)
  const file = join(folder, `fp2-step${written++}.mjs`)
  writeFileSync(file, source)
  const mod: { readonly default: F } = await import(pathToFileURL(file).href)
  return { fn: mod.default, source }
}

const decodeWrites = Schema.decodeUnknownSync(Schema.Array(Machine.ObservedWrite))

describe('H4: observed replay retains sets when a row key changes', () => {
  it('uses the renamed scalar row even when another row comes first', () => {
    const Row = Schema.Struct({
      id: Text.wellFormed,
      tags: Schema.optionalKey(Sets.of(Schema.Int)),
    })
    const Rows = Arr.keyed(Row, row => row.id)
    const State = Schema.Struct({ rows: Rows })
    const rename = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.patch(state.rows, 'a', () => ({ id: 'b', tags: Sets.include([1, 2], 3) })),
      ],
    })
    const before = { rows: Keyed.make(Rows, [{ id: 'other' }, { id: 'a', tags: new Set([1, 2]) }]) }
    const expected = Result.getOrThrow(Transition.step(rename, before, {})).state.rows.toArray()
    const { writes } = Result.getOrThrow(Machine.stepObserved(rename, before, {}))
    const decoded = decodeWrites(JSON.parse(JSON.stringify(writes)))
    expect(writes).toMatchObject([
      { kind: 'keyed-field', key: { value: 'a' }, field: 'tags' },
      { kind: 'keyed-field', key: { value: 'a' }, field: 'id' },
    ])
    expect(expected).toEqual([{ id: 'other' }, { id: 'b', tags: new Set([1, 2, 3]) }])
    for (const receipt of [writes, decoded]) {
      expect(Machine.applyObserved(before, receipt).rows.toArray()).toEqual(expected)
      expect(LoweredObserved.applyObserved(before, receipt).rows.toArray()).toEqual(expected)
    }
  })

  it('uses the removed structured row when renaming the only row', () => {
    const Row = Schema.Struct({ org: Text.wellFormed, seq: Schema.Int, tags: Sets.of(Schema.Int) })
    const Rows = Arr.keyed(
      Row,
      Key.by(row => [row.org, row.seq]),
    )
    const State = Schema.Struct({ rows: Rows })
    const rename = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.patch(state.rows, ['a', 1], () => ({ seq: 2 }))],
    })
    const before = { rows: Keyed.make(Rows, [{ org: 'a', seq: 1, tags: new Set([1, 2]) }]) }
    const expected = Result.getOrThrow(Transition.step(rename, before, {})).state.rows.toArray()
    const { writes } = Result.getOrThrow(Machine.stepObserved(rename, before, {}))
    const decoded = decodeWrites(JSON.parse(JSON.stringify(writes)))
    expect(writes.map(write => write.kind)).toEqual(['keyed-remove', 'keyed-insert'])
    expect(expected).toEqual([{ org: 'a', seq: 2, tags: new Set([1, 2]) }])
    for (const receipt of [writes, decoded]) {
      expect(Machine.applyObserved(before, receipt).rows.toArray()).toEqual(expected)
      expect(LoweredObserved.applyObserved(before, receipt).rows.toArray()).toEqual(expected)
    }
  })

  it('can rename a scalar key held in an Option', () => {
    const Row = Schema.Struct({ id: Schema.Option(Text.wellFormed), tags: Sets.of(Schema.Int) })
    const Rows = Arr.keyed(Row, row => row.id)
    const State = Schema.Struct({ rows: Rows })
    const rename = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.patch(state.rows, 'a', () => ({ id: 'b' }))],
    })
    const before = { rows: Keyed.make(Rows, [{ id: Option.some('a'), tags: new Set([2]) }]) }
    const { writes } = Result.getOrThrow(Machine.stepObserved(rename, before, {}))
    const receipt = decodeWrites(JSON.parse(JSON.stringify(writes)))
    const expected = Result.getOrThrow(Transition.step(rename, before, {})).state.rows.toArray()
    expect(Machine.applyObserved(before, receipt).rows.toArray()).toEqual(expected)
    expect(LoweredObserved.applyObserved(before, receipt).rows.toArray()).toEqual([
      { id: { _tag: 'Some', value: 'b' }, tags: new Set([2]) },
    ])
  })

  it('restores each structured row from its original position after consecutive removals', () => {
    const Row = Schema.Struct({ org: Text.wellFormed, seq: Schema.Int, tags: Sets.of(Schema.Int) })
    const Rows = Arr.keyed(
      Row,
      Key.by(row => [row.org, row.seq]),
    )
    const State = Schema.Struct({ rows: Rows })
    const shift = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.patchWhere(
          state.rows,
          row => Eq.is(row.org, 'a'),
          row => ({
            seq: Num.add(row.seq, 1),
          }),
        ),
      ],
    })
    const before = {
      rows: Keyed.make(Rows, [
        { org: 'a', seq: 1, tags: new Set([8]) },
        { org: 'a', seq: 2, tags: new Set([9]) },
      ]),
    }
    const { writes } = Result.getOrThrow(Machine.stepObserved(shift, before, {}))
    expect(writes.map(write => write.kind)).toEqual([
      'keyed-remove',
      'keyed-remove',
      'keyed-insert',
      'keyed-insert',
    ])
    const receipt = decodeWrites(JSON.parse(JSON.stringify(writes)))
    const expected = Result.getOrThrow(Transition.step(shift, before, {})).state.rows.toArray()
    expect(Machine.applyObserved(before, receipt).rows.toArray()).toEqual(expected)
    const cold = {
      rows: LoweredObserved.keyedStructured({ tuple: ['org', 'seq'] }, before.rows.toArray()),
    }
    expect(LoweredObserved.applyObserved(cold, receipt).rows.toArray()).toEqual(expected)
  })

  it('restores each removed row by the place it held before the batch, rows of other forms beside it', () => {
    // The second row holds no set: read from the list after the first removal, its place is the first's.
    const Row = Schema.Struct({
      org: Text.wellFormed,
      seq: Schema.Int,
      tags: Schema.optionalKey(Sets.of(Schema.Int)),
    })
    const Rows = Arr.keyed(
      Row,
      Key.by(row => [row.org, row.seq]),
    )
    const State = Schema.Struct({ rows: Rows })
    const shift = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.patchWhere(
          state.rows,
          row => Eq.is(row.org, 'a'),
          row => ({ seq: Num.add(row.seq, 1) }),
        ),
      ],
    })
    const before = {
      rows: Keyed.make(Rows, [
        { org: 'a', seq: 1, tags: new Set([8]) },
        { org: 'a', seq: 2 },
      ]),
    }
    const { writes } = Result.getOrThrow(Machine.stepObserved(shift, before, {}))
    const receipt = decodeWrites(JSON.parse(JSON.stringify(writes)))
    const expected = Result.getOrThrow(Transition.step(shift, before, {})).state.rows.toArray()
    const cold = {
      rows: LoweredObserved.keyedStructured({ tuple: ['org', 'seq'] }, before.rows.toArray()),
    }
    expect(LoweredObserved.applyObserved(cold, receipt).rows.toArray()).toEqual(expected)
  })
})

// ---------------------------------------------------------------------------
// H1: Machine.each absent-capable ancestor reads on placed transitions
// ---------------------------------------------------------------------------
describe('H1: Machine.each emits absent-capable ancestor reads for nested writes', () => {
  it('covers nullable single-field nested struct ancestor so clearing parent is not disjoint', () => {
    const Sub = Schema.Struct({ x: Schema.Int })
    const Req = Schema.Struct({ x: Schema.Int })
    const Row = Schema.Struct({
      id: Text.wellFormed,
      sub: Schema.NullOr(Sub),
      optSub: Schema.optionalKey(Sub),
      req: Req,
      other: Schema.Int,
    })
    const Rows = Arr.keyed(Row, r => r.id)
    const ParentState = Schema.Struct({ rows: Rows })

    const Child = Machine.make({
      state: Row,
      transitions: {
        SetX: Transition.make({
          state: Row,
          input: Schema.Struct({ n: Schema.Int }),
          apply: ({ state, input }) => [Transition.set(state.sub.x, input.n)],
        }),
        ClearSub: Transition.make({
          state: Row,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.sub, null)],
        }),
        SetOptSubX: Transition.make({
          state: Row,
          input: Schema.Struct({ n: Schema.Int }),
          apply: ({ state, input }) => [Transition.set(state.optSub.x, input.n)],
        }),
        SetOptSubWhole: Transition.make({
          state: Row,
          input: Schema.Struct({ n: Schema.Int }),
          apply: ({ state, input }) => [
            Transition.set(state.optSub, Rec.make(Sub, { x: input.n })),
          ],
        }),
        SetReqX: Transition.make({
          state: Row,
          input: Schema.Struct({ n: Schema.Int }),
          apply: ({ state, input }) => [Transition.set(state.req.x, input.n)],
        }),
        ResetReq: Transition.make({
          state: Row,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.req, { x: 0 })],
        }),
        SetOther: Transition.make({
          state: Row,
          input: Schema.Struct({ n: Schema.Int }),
          apply: ({ state, input }) => [Transition.set(state.other, input.n)],
        }),
      },
    })

    const p = Path.from(ParentState)
    const Parent = Machine.make({
      state: ParentState,
      transitions: { ...Machine.each(p.rows, Child).transitions },
    })

    const standaloneClear = Transition.make({
      state: ParentState,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.patch(state.rows, 'a', () => ({ sub: null }))],
    })

    const fpSetX = Transition.footprint(Parent.transitions.SetX)
    const fpClear = Transition.footprint(Parent.transitions.ClearSub)
    const fpStandaloneClear = Transition.footprint(standaloneClear)
    const fpSetOther = Transition.footprint(Parent.transitions.SetOther)
    const fpSetReqX = Transition.footprint(Parent.transitions.SetReqX)
    const fpResetReq = Transition.footprint(Parent.transitions.ResetReq)
    const fpSetOptSubX = Transition.footprint(Parent.transitions.SetOptSubX)
    const fpSetOptSubWhole = Transition.footprint(Parent.transitions.SetOptSubWhole)

    expect(Graph.disjoint(fpClear.writes, fpSetX.reads)).toBe(false)
    expect(Graph.disjoint(fpStandaloneClear.writes, fpSetX.reads)).toBe(false)
    expect(Graph.disjoint(fpSetOptSubWhole.writes, fpSetOptSubX.reads)).toBe(false)
    expect(Option.getOrThrow(Graph.readPaths(Graph.ofState(fpSetX).reads))).toContainEqual([
      'rows',
      '*',
      'sub',
    ])
    expect(Option.getOrThrow(Graph.readPaths(Graph.ofState(fpSetOptSubX).reads))).toContainEqual([
      'rows',
      '*',
      'optSub',
    ])

    // Sibling field write and required nested struct write keep precision.
    expect(Graph.disjoint(fpSetOther.writes, fpSetX.reads)).toBe(true)
    expect(Option.getOrThrow(Graph.readPaths(Graph.ofState(fpSetReqX).reads))).not.toContainEqual([
      'rows',
      '*',
      'req',
    ])
    expect(Graph.disjoint(fpResetReq.writes, fpSetReqX.reads)).toBe(true)

    // Witness: stepping ClearSub flips SetX from admitted to Unwritable.
    const s0: typeof ParentState.Type = {
      rows: Keyed.make(Rows, [{ id: 'a', sub: { x: 1 }, req: { x: 1 }, other: 0 }]),
    }
    const before = Machine.dispatch(Parent, s0, { _tag: 'SetX', input: { id: 'a', n: 5 } })
    expect(Result.isSuccess(before)).toBe(true)
    const cleared = Result.getOrThrow(
      Machine.dispatch(Parent, s0, { _tag: 'ClearSub', input: { id: 'a' } }),
    )
    const after = Machine.dispatch(Parent, cleared.state, {
      _tag: 'SetX',
      input: { id: 'a', n: 5 },
    })
    expect(Result.isFailure(after)).toBe(true)
    if (Result.isFailure(after)) {
      expect(after.failure.why._tag).toBe('Unwritable')
    }
  })

  it('covers nullable two-field struct when both fields are written, and deep nullable ancestors', () => {
    const Sub2 = Schema.Struct({ x: Schema.Int, y: Schema.Int })
    const Inner = Schema.Struct({ x: Schema.Int })
    const OuterOnlyB = Schema.Struct({ b: Schema.NullOr(Inner) })
    const Row = Schema.Struct({
      id: Text.wellFormed,
      sub: Schema.NullOr(Sub2),
      a: OuterOnlyB,
    })
    const Rows = Arr.keyed(Row, r => r.id)
    const ParentState = Schema.Struct({ rows: Rows })

    const Child = Machine.make({
      state: Row,
      transitions: {
        SetBoth: Transition.make({
          state: Row,
          input: Schema.Struct({ x: Schema.Int, y: Schema.Int }),
          apply: ({ state, input }) => [
            Transition.set(state.sub.x, input.x),
            Transition.set(state.sub.y, input.y),
          ],
        }),
        ClearSub: Transition.make({
          state: Row,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.sub, null)],
        }),
        Deep: Transition.make({
          state: Row,
          input: Schema.Struct({ n: Schema.Int }),
          apply: ({ state, input }) => [Transition.set(state.a.b.x, input.n)],
        }),
        ClearB: Transition.make({
          state: Row,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.a, { b: null })],
        }),
      },
    })

    const p = Path.from(ParentState)
    const Parent = Machine.make({
      state: ParentState,
      transitions: { ...Machine.each(p.rows, Child).transitions },
    })

    const fpSetBoth = Transition.footprint(Parent.transitions.SetBoth)
    const fpClearSub = Transition.footprint(Parent.transitions.ClearSub)
    expect(Graph.disjoint(fpClearSub.writes, fpSetBoth.reads)).toBe(false)

    const fpDeep = Transition.footprint(Parent.transitions.Deep)
    const fpClearB = Transition.footprint(Parent.transitions.ClearB)
    expect(Graph.disjoint(fpClearB.writes, fpDeep.reads)).toBe(false)
    const deepReadPaths = Option.getOrThrow(Graph.readPaths(Graph.ofState(fpDeep).reads))
    expect(deepReadPaths).toContainEqual(['rows', '*', 'a', 'b'])
    expect(deepReadPaths).not.toContainEqual(['rows', '*', 'a'])
  })

  it('covers Machine.each inside Machine.states, nested Machine.each, and Machine.lift over Machine.each', () => {
    const Sub = Schema.Struct({ x: Schema.Int })
    const Item = Schema.Struct({ id: Text.wellFormed, sub: Schema.NullOr(Sub) })
    const Items = Arr.keyed(Item, i => i.id)
    const ItemMachine = Machine.make({
      state: Item,
      transitions: {
        SetSubX: Transition.make({
          state: Item,
          input: Schema.Struct({ n: Schema.Int }),
          apply: ({ state, input }) => [Transition.set(state.sub.x, input.n)],
        }),
        ClearItemSub: Transition.make({
          state: Item,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.sub, null)],
        }),
      },
    })

    // 1. Machine.each inside Machine.states
    const App = Machine.make({
      states: Machine.states({
        Active: { items: Machine.each(Items, ItemMachine) },
        Done: {},
      }),
      start: ({ state }) => state.Active({}),
      transitions: ({ state, from }) => ({
        Finish: from(state.Active).to(state.Done),
      }),
    })
    const fpAppSet = Transition.footprint(App.transitions.SetSubX)
    const fpAppClear = Transition.footprint(App.transitions.ClearItemSub)
    expect(Graph.disjoint(fpAppClear.writes, fpAppSet.reads)).toBe(false)
    expect(Option.getOrThrow(Graph.readPaths(Graph.ofState(fpAppSet).reads))).toContainEqual([
      'items',
      '*',
      'sub',
    ])

    // 2. Nested Machine.each (with colliding key name `id`)
    const Group = Schema.Struct({ id: Text.wellFormed, items: Items })
    const Groups = Arr.keyed(Group, g => g.id)
    const pGroup = Path.from(Group)
    const GroupMachine = Machine.make({
      state: Group,
      transitions: { ...Machine.each(pGroup.items, ItemMachine).transitions },
    })
    const NestedState = Schema.Struct({ groups: Groups })
    const pNested = Path.from(NestedState)
    const NestedMachine = Machine.make({
      state: NestedState,
      transitions: { ...Machine.each(pNested.groups, GroupMachine).transitions },
    })
    const fpNestedSet = Transition.footprint(NestedMachine.transitions.SetSubX)
    const fpNestedClear = Transition.footprint(NestedMachine.transitions.ClearItemSub)
    expect(Graph.disjoint(fpNestedClear.writes, fpNestedSet.reads)).toBe(false)
    expect(Option.getOrThrow(Graph.readPaths(Graph.ofState(fpNestedSet).reads))).toContainEqual([
      'groups',
      '*',
      'items',
      '*',
      'sub',
    ])

    // 3. Machine.lift wrapping a machine that contains Machine.each
    const LiftedState = Schema.Struct({ mid: Group })
    const pLifted = Path.from(LiftedState)
    const LiftedMachine = Machine.make({
      state: LiftedState,
      transitions: { ...Machine.lift(pLifted.mid, GroupMachine).transitions },
    })
    const fpLiftedSet = Transition.footprint(LiftedMachine.transitions.SetSubX)
    const fpLiftedClear = Transition.footprint(LiftedMachine.transitions.ClearItemSub)
    expect(Graph.disjoint(fpLiftedClear.writes, fpLiftedSet.reads)).toBe(false)
    expect(Option.getOrThrow(Graph.readPaths(Graph.ofState(fpLiftedSet).reads))).toContainEqual([
      'mid',
      'items',
      '*',
      'sub',
    ])
  })
})

// ---------------------------------------------------------------------------
// H2: ops/reads.ts related-rows source provenance separation
// ---------------------------------------------------------------------------
describe('H2: ops/reads.ts separates reads from provenance for RowsOver.Related', () => {
  const Line = Schema.Struct({ qty: Schema.Int })
  const Lines = Relation.make('lines', Line, { cardinality: 'many' })
  const Order = Schema.Struct({ id: Text.wellFormed })
  const State = Schema.Struct({
    orders: Schema.Tuple([Order]),
    at: Schema.Int,
    flag: Schema.Boolean,
    kind: Schema.Literals(['a', 'b']),
    o1: Order,
    o2: Order,
    maybeOrder: Schema.NullOr(Order),
    out: Schema.NullOr(Schema.Int),
  })
  const $ = Path.forEnv({ state: State })

  it('emits direct source reads for Related over Arr.at so writesOverlapReads, residualSettled and Pairs.commutes stay sound', () => {
    const relatedOverAt = Relation.sum(Arr.at($.state.orders, $.state.at), Lines, line => line.qty)
    const reads = Expr.reads(relatedOverAt)

    expect(Option.getOrThrow(reads)).toContainEqual(['state', 'orders'])
    expect(Option.getOrThrow(reads)).not.toContainEqual(['state', 'orders', '<lines', '*', 'qty'])
    // At a literal index the position is its path (row 228), a direct row read as `o1` is.
    expect(
      Option.getOrThrow(Expr.reads(Relation.sum(Arr.at($.state.orders, 0), Lines, l => l.qty))),
    ).toEqual([['state', 'orders', '0', '<lines', '*', 'qty']])

    const T1 = Transition.make({
      state: State,
      input: Schema.Struct({ order: Order }),
      apply: ({ state, input }) => [Transition.set(state.orders[0], input.order)],
    })
    const T2 = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.set(
          state.out,
          Relation.sum(Arr.at(state.orders, state.at), Lines, line => line.qty),
        ),
      ],
    })

    const t1Writes = Transition.footprint(T1).writes
    expect(Graph.writesOverlapReads(t1Writes, readsAt(Graph.Root.Env, reads))).toBe(true)

    const settled = residualSettled(Path.nodeOf(relatedOverAt), {})
    expect(settled._tag).toBe('Open')
    if (settled._tag === 'Open') {
      expect(Graph.writesOverlapReads(t1Writes, readsAt(Graph.Root.Env, settled.reads))).toBe(true)
    }

    expect(Verdict.isUnknown(Pairs.commutes(T1, T2))).toBe(true)

    // Witness: T1;T2 and T2;T1 disagree when orders[0] changes.
    const order1 = Relation.withRows({ id: 'o1' }, Lines, [{ qty: 10 }])
    const order2 = Relation.withRows({ id: 'o2' }, Lines, [{ qty: 99 }])
    const s0: typeof State.Type = {
      orders: [order1],
      at: 0,
      flag: true,
      kind: 'a',
      o1: order1,
      o2: order2,
      maybeOrder: null,
      out: null,
    }
    const t1ThenT2 = Result.flatMap(Transition.step(T1, s0, { order: order2 }), r =>
      Transition.step(T2, r.state, {}),
    )
    const t2ThenT1 = Result.flatMap(Transition.step(T2, s0, {}), r =>
      Transition.step(T1, r.state, { order: order2 }),
    )
    // T1 stores only the fields Order declares (#915), so the row it writes holds no related
    // rows and T2 reads their sum as null; T2 first reads order1's.
    expect(Result.getOrThrow(t1ThenT2).state.out).toBe(null)
    expect(Result.getOrThrow(t2ThenT1).state.out).toBe(10)
  })

  it('separates condition and selector reads from row provenance in If, Match, Opt.getOrElse and direct Path', () => {
    const overIf = Relation.sum(
      Expr.when($.state.flag, { then: $.state.o1, else: $.state.o2 }),
      Lines,
      line => line.qty,
    )
    const ifReads = Option.getOrThrow(Expr.reads(overIf))
    expect(ifReads).toContainEqual(['state', 'flag'])
    expect(ifReads).not.toContainEqual(['state', 'flag', '<lines', '*', 'qty'])
    expect(ifReads).toContainEqual(['state', 'o1', '<lines', '*', 'qty'])
    expect(ifReads).toContainEqual(['state', 'o2', '<lines', '*', 'qty'])

    const FlipFlag = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.flag, Bool.not(state.flag))],
    })
    const ReadIf = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.set(
          state.out,
          Relation.sum(
            Expr.when(state.flag, { then: state.o1, else: state.o2 }),
            Lines,
            line => line.qty,
          ),
        ),
      ],
    })
    expect(Verdict.isUnknown(Pairs.commutes(FlipFlag, ReadIf))).toBe(true)

    const overMatch = Relation.sum(
      Expr.match($.state.kind, { a: $.state.o1, b: $.state.o2 }),
      Lines,
      line => line.qty,
    )
    const matchReads = Option.getOrThrow(Expr.reads(overMatch))
    expect(matchReads).toContainEqual(['state', 'kind'])
    expect(matchReads).not.toContainEqual(['state', 'kind', '<lines', '*', 'qty'])
    expect(matchReads).toContainEqual(['state', 'o1', '<lines', '*', 'qty'])
    expect(matchReads).toContainEqual(['state', 'o2', '<lines', '*', 'qty'])

    const overCoalesce = Relation.sum(
      Opt.getOrElse($.state.maybeOrder, $.state.o1),
      Lines,
      line => line.qty,
    )
    const coalesceReads = Option.getOrThrow(Expr.reads(overCoalesce))
    expect(coalesceReads).toContainEqual(['state', 'maybeOrder', '<lines', '*', 'qty'])
    expect(coalesceReads).toContainEqual(['state', 'o1', '<lines', '*', 'qty'])

    // Direct row Path keeps relation-slot precision (writing o1.id does not overlap).
    const direct = Relation.sum($.state.o1, Lines, line => line.qty)
    const directReads = Expr.reads(direct)
    expect(Option.getOrThrow(directReads)).toEqual([['state', 'o1', '<lines', '*', 'qty']])
    expect(
      Graph.writesOverlapReads(
        writesAt(Graph.Root.Env, ['state', 'o1', 'id']),
        readsAt(Graph.Root.Env, directReads),
      ),
    ).toBe(false)
    expect(
      Graph.writesOverlapReads(
        writesAt(Graph.Root.Env, ['state', 'o1']),
        readsAt(Graph.Root.Env, directReads),
      ),
    ).toBe(true)

    // Bodyless Relation.count over Arr.at and Expr.when also separates auxiliary reads.
    const countAt = Relation.count(Arr.at($.state.orders, $.state.at), Lines)
    expect(Option.getOrThrow(Expr.reads(countAt))).toEqual([
      ['state', 'orders'],
      ['state', 'at'],
    ])
    const countIf = Relation.count(
      Expr.when($.state.flag, { then: $.state.o1, else: $.state.o2 }),
      Lines,
    )
    const countIfReads = Option.getOrThrow(Expr.reads(countIf))
    expect(countIfReads).toContainEqual(['state', 'flag'])
    expect(countIfReads).toContainEqual(['state', 'o1', '<lines'])
    expect(countIfReads).toContainEqual(['state', 'o2', '<lines'])
    expect(countIfReads).not.toContainEqual(['state', 'flag', '<lines'])
  })

  it('separates bound condition reads when Related is nested inside an outer list fold', () => {
    const Wrapper = Schema.Struct({ active: Schema.Boolean, primary: Order, backup: Order })
    const NestedState = Schema.Struct({ wrappers: Schema.Array(Wrapper) })
    const $n = Path.forEnv({ state: NestedState })
    const nested = Arr.sum($n.state.wrappers, w =>
      Relation.sum(
        Expr.when(w.active, { then: w.primary, else: w.backup }),
        Lines,
        line => line.qty,
      ),
    )
    const reads = Option.getOrThrow(Expr.reads(nested))
    expect(reads).toContainEqual(['state', 'wrappers', '*', 'active'])
    expect(reads).not.toContainEqual(['state', 'wrappers', '*', 'active', '<lines', '*', 'qty'])
    expect(reads).toContainEqual(['state', 'wrappers', '*', 'primary', '<lines', '*', 'qty'])
    expect(reads).toContainEqual(['state', 'wrappers', '*', 'backup', '<lines', '*', 'qty'])
    expect(evalNode(Path.nodeOf(nested), { state: { wrappers: [] } })).toBe(0)
  })
})

// ---------------------------------------------------------------------------
// H3: Compile.source lowered JS (`loweredStructured.move`) agrees with step/Compile
// ---------------------------------------------------------------------------
describe('H3: loweredStructured.move agrees with Transition.step and in-process Compile', () => {
  const Row = Schema.Struct({ org: Text.wellFormed, seq: Schema.Int, qty: Schema.Int })
  const Rows = Arr.keyed(
    Row,
    Key.by(r => [r.org, r.seq]),
  )
  const State = Schema.Struct({ rows: Rows })
  const StrictInput = Schema.Struct({
    key: Schema.Tuple([Schema.String, Schema.Number]),
    to: Schema.Number,
  })
  const NullableInput = Schema.Struct({
    key: Schema.NullOr(Schema.Tuple([Schema.String, Schema.Number])),
    to: Schema.NullOr(Schema.Number),
  })
  const TMoveStrict = Transition.make({
    state: State,
    input: StrictInput,
    apply: ({ state, input }) => [Transition.move(state.rows, input.key, input.to)],
  })
  const TMove = Transition.make({
    state: State,
    input: NullableInput,
    apply: ({ state, input }) => [
      Transition.set(
        state.rows,
        wrap<
          Transition.TransitionEnv<typeof State.Type, typeof NullableInput.Type>,
          ReadonlyArray<typeof Row.Type>
        >(
          Node.Call({
            op: moveOp,
            args: [
              Path.nodeOf(state.rows),
              Node.Lit({ value: { tuple: ['org', 'seq'] } }),
              Path.nodeOf(input.key),
              Path.nodeOf(input.to),
            ],
          }),
        ),
      ),
    ],
  })

  type StepAnswer =
    | { readonly ok: true; readonly rows: ReadonlyArray<typeof Row.Type> }
    | { readonly ok: false; readonly reason: string }

  type CompiledAnswer =
    | {
        readonly ok: true
        readonly rows: ReadonlyArray<typeof Row.Type>
        readonly writes: ReadonlyArray<ReadonlyArray<string>>
      }
    | { readonly ok: false; readonly reason: string }

  const reasonOfStep = (
    outcome: Result.Result<Transition.StepResult<typeof State.Type, never>, Transition.Refused>,
  ): StepAnswer =>
    Result.match(outcome, {
      onSuccess: s => ({
        ok: true,
        rows: s.state.rows.toArray(),
      }),
      onFailure: f => ({
        ok: false,
        reason: f.why._tag === 'Evaluation' ? f.why.refusal.reason : f.why._tag,
      }),
    })

  const reasonOfCompiled = (outcome: Compile.Outcome<typeof State.Type, never>): CompiledAnswer =>
    outcome.ok
      ? {
          ok: true,
          rows: outcome.state.rows.toArray(),
          writes: outcome.writes,
        }
      : {
          ok: false,
          reason: outcome.why._tag === 'Evaluation' ? outcome.why.refusal.reason : outcome.why._tag,
        }

  it('agrees on refusal reasons, outcomes, and writes across unsafe-integer, non-finite, unportable, null and valid moves', async () => {
    const compiled = Compile.transition(TMove)
    const { fn: lowered } = await printed(compiled)
    const compiledStrict = Compile.transition(TMoveStrict)
    const { fn: loweredStrict } = await printed(compiledStrict)

    const populated = Keyed.make(Rows, [
      { org: 'a', seq: 1, qty: 10 },
      { org: 'a', seq: 2, qty: 20 },
      { org: '\uFFFD', seq: 3, qty: 30 },
    ])
    const empty = Keyed.empty(Rows)

    const cases: ReadonlyArray<{
      readonly label: string
      readonly state: typeof State.Type
      readonly input: typeof NullableInput.Type
      readonly expectedReason?: string
      readonly expectedWrites?: ReadonlyArray<ReadonlyArray<string>>
    }> = [
      {
        label: 'unsafe integer index on populated list',
        state: { rows: populated },
        input: { key: ['a', 1], to: 1e20 },
        expectedReason: 'unsafe-integer',
      },
      {
        label: 'NaN index on populated list',
        state: { rows: populated },
        input: { key: ['a', 1], to: Number.NaN },
        expectedReason: 'non-finite',
      },
      {
        label: 'Infinity index on populated list',
        state: { rows: populated },
        input: { key: ['a', 1], to: Number.POSITIVE_INFINITY },
        expectedReason: 'non-finite',
      },
      {
        label: 'null key with NaN index',
        state: { rows: populated },
        input: { key: null, to: Number.NaN },
        expectedReason: 'non-finite',
      },
      {
        label: 'null key with fractional index',
        state: { rows: populated },
        input: { key: null, to: 1.5 },
        expectedReason: 'ill-typed',
      },
      {
        label: 'null key with unsafe integer index',
        state: { rows: populated },
        input: { key: null, to: 1e20 },
        expectedReason: 'unsafe-integer',
      },
      {
        label: 'empty list with NUL string key',
        state: { rows: empty },
        input: { key: ['a\0', 1], to: 0 },
        expectedReason: 'unportable',
      },
      {
        label: 'empty list with NaN in key',
        state: { rows: empty },
        input: { key: ['a', Number.NaN], to: 0 },
        expectedReason: 'non-finite',
      },
      {
        label: 'empty list with Infinity in key',
        state: { rows: empty },
        input: { key: ['a', Number.POSITIVE_INFINITY], to: 0 },
        expectedReason: 'non-finite',
      },
      {
        label: 'null key with null index on populated list is no-op',
        state: { rows: populated },
        input: { key: null, to: null },
        expectedWrites: [],
      },
      {
        label: 'non-null key with null index on populated list is ill-typed',
        state: { rows: populated },
        input: { key: ['a', 1], to: null },
        expectedReason: 'ill-typed',
      },
      {
        label: 'valid move reorders list and reports write',
        state: { rows: populated },
        input: { key: ['a', 1], to: 2 },
        expectedWrites: [['rows']],
      },
      {
        label: 'already-at-index move is no-op',
        state: { rows: populated },
        input: { key: ['a', 1], to: 0 },
        expectedWrites: [],
      },
      {
        label: 'missing key move is no-op',
        state: { rows: populated },
        input: { key: ['missing', 9], to: 0 },
        expectedWrites: [],
      },
      {
        label: 'lone surrogate key matches well-formed row key',
        state: { rows: populated },
        input: { key: ['\uD800', 3], to: 0 },
        expectedWrites: [['rows']],
      },
    ]

    for (const c of cases) {
      const stepped = reasonOfStep(Transition.step(TMove, c.state, c.input))
      const inProc = reasonOfCompiled(compiled(c.state, c.input))
      const fromSrc = reasonOfCompiled(lowered(c.state, c.input))

      expect(fromSrc, `${c.label}: lowered vs in-process`).toEqual(inProc)
      expect(fromSrc.ok, `${c.label}: expected admission`).toBe(c.expectedReason === undefined)
      expect(fromSrc.ok, `${c.label}: lowered vs step ok`).toBe(stepped.ok)
      if (!stepped.ok && !fromSrc.ok) {
        expect(fromSrc.reason, `${c.label}: reason`).toBe(stepped.reason)
        if (c.expectedReason !== undefined) {
          expect(fromSrc.reason, `${c.label}: expected reason`).toBe(c.expectedReason)
        }
      } else if (stepped.ok && fromSrc.ok) {
        expect(fromSrc.rows, `${c.label}: rows`).toEqual(stepped.rows)
        if (c.expectedWrites !== undefined) {
          expect(fromSrc.writes, `${c.label}: writes`).toEqual(c.expectedWrites)
        }
      }
    }

    // Also exercise Transition.move directly (non-null key/index) on unsafe-integer, non-finite and NUL key.
    const strictCases: ReadonlyArray<readonly [typeof State.Type, typeof StrictInput.Type]> = [
      [{ rows: populated }, { key: ['a', 1], to: 1e20 }],
      [{ rows: populated }, { key: ['a', 1], to: Number.NaN }],
      [{ rows: empty }, { key: ['a\0', 1], to: 0 }],
      [{ rows: populated }, { key: ['a', 1], to: 2 }],
    ]
    for (const [state, inp] of strictCases) {
      expect(reasonOfCompiled(loweredStrict(state, inp))).toEqual(
        reasonOfCompiled(compiledStrict(state, inp)),
      )
    }

    // Null source checks: key and index validation still run before returning null.
    const selector = empty.structured!.shape
    expect(LoweredStructured.move(null, selector, ['a', 1], null)).toBeNull()
    expect(() => LoweredStructured.move(null, selector, ['a\0', 1], 0)).toThrow()
    expect(() => LoweredStructured.move(null, selector, ['a', 1], 1e20)).toThrow()
  })

  it('refuses structured-object key with NUL or non-finite values on empty list', async () => {
    const ObjRows = Arr.keyed(
      Row,
      Key.by(r => ({ org: r.org, seq: r.seq })),
    )
    const ObjState = Schema.Struct({ rows: ObjRows })
    const ObjInput = Schema.Struct({
      key: Schema.Struct({ org: Schema.String, seq: Schema.Number }),
      to: Schema.Number,
    })
    const TObjMove = Transition.make({
      state: ObjState,
      input: ObjInput,
      apply: ({ state, input }) => [Transition.move(state.rows, input.key, input.to)],
    })
    const compiled = Compile.transition(TObjMove)
    const { fn: lowered } = await printed(compiled)
    const empty = { rows: Keyed.empty(ObjRows) }

    const cases: ReadonlyArray<readonly [typeof ObjInput.Type, string]> = [
      [{ key: { org: 'x\0', seq: 1 }, to: 0 }, 'unportable'],
      [{ key: { org: 'x', seq: Number.NEGATIVE_INFINITY }, to: 0 }, 'non-finite'],
    ]
    for (const [inp, expected] of cases) {
      const inProc = compiled(empty, inp)
      const fromSrc = lowered(empty, inp)
      expect(fromSrc.ok).toBe(false)
      expect(inProc.ok).toBe(false)
      if (!inProc.ok && !fromSrc.ok) {
        expect(fromSrc.why._tag).toBe('Evaluation')
        if (fromSrc.why._tag === 'Evaluation' && inProc.why._tag === 'Evaluation') {
          expect(fromSrc.why.refusal.reason).toBe(expected)
          expect(fromSrc.why.refusal.reason).toBe(inProc.why.refusal.reason)
        }
      }
    }
  })

  it('seeded search: placed writeChecks, compiled Rec.make keyed fields, and Set replay on new/renamed rows', async () => {
    const nextInt = drawBelow(2026120699)

    const Sub = Schema.Struct({ x: Schema.Int })
    const Row = Schema.Struct({
      id: Text.wellFormed,
      sub: Schema.NullOr(Sub),
      tags: Sets.of(Schema.Int),
      flag: Schema.Boolean,
    })
    const Rows = Arr.keyed(Row, r => r.id)
    const State = Schema.Struct({ rows: Rows, other: Schema.Int })

    const Child = Machine.make({
      state: Row,
      transitions: {
        SetX: Transition.make({
          state: Row,
          input: Schema.Struct({ n: Schema.Int }),
          apply: ({ state, input }) => [Transition.set(state.sub.x, input.n)],
        }),
      },
    })
    const Parent = Machine.make({
      state: State,
      transitions: { ...Machine.each(Path.from(State).rows, Child).transitions },
    })
    const LiftedSetX = Transition.lift(
      Path.make<typeof State.Type, typeof State.Type>([]),
      Parent.transitions.SetX,
      { state: State },
    )
    const writeExpr = wrap<
      {
        readonly state: typeof State.Type
        readonly input: { readonly id: string; readonly n: number }
      },
      ReadonlyArray<typeof Row.Type>
    >(Path.nodeOf(Parent.transitions.SetX.writes[0]!.value))
    const findOverWrite = Arr.find(
      writeExpr,
      r => Eq.is(r.id, 'b'),
      r => r.flag,
    )

    const ClearSubA = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.patch(state.rows, 'a', () => ({ sub: null }))],
    })
    const SetOther = Transition.make({
      state: State,
      input: Schema.Struct({ v: Schema.Int }),
      apply: ({ state, input }) => [Transition.set(state.other, input.v)],
    })
    const RenameFlag = Transition.make({
      state: State,
      input: Schema.Struct({ nextId: Text.wellFormed }),
      apply: ({ state, input }) => [
        Transition.patchWhere(
          state.rows,
          r => r.flag,
          () => ({ id: input.nextId }),
        ),
      ],
    })
    const AppendRow = Transition.make({
      state: State,
      input: Schema.Struct({ id: Text.wellFormed, t: Schema.Int }),
      apply: ({ state, input }) => [
        Transition.append(state.rows, {
          id: input.id,
          sub: Rec.make(Sub, { x: input.t }),
          tags: Sets.include([1], input.t),
          flag: false,
        }),
      ],
    })
    const InsertRow = Transition.make({
      state: State,
      input: Schema.Struct({ id: Text.wellFormed, t: Schema.Int }),
      apply: ({ state, input }) => [
        Transition.insert(state.rows, {
          id: input.id,
          sub: null,
          tags: Sets.include([2], input.t),
          flag: false,
        }),
      ],
    })
    const SetAtRow = Transition.make({
      state: State,
      input: Schema.Struct({ id: Text.wellFormed, t: Schema.Int }),
      apply: ({ state, input }) => [
        Transition.setAt(
          state.rows,
          0,
          Rec.make(Row, {
            id: input.id,
            sub: Rec.make(Sub, { x: input.t }),
            tags: Sets.include([3], input.t),
            flag: true,
          }),
        ),
      ],
    })

    const RecItem = Schema.Struct({ id: Text.wellFormed, v: Schema.Int })
    const RecItems = Arr.keyed(RecItem, i => i.id)
    const RecBox = Schema.Struct({ items: RecItems })
    const RecState = Schema.Struct({ x: Schema.Int })
    const EmitRec = Transition.make({
      state: RecState,
      input: Schema.Struct({ items: Schema.Array(RecItem), x: Schema.Int }),
      apply: ({ state, input }) => [Transition.set(state.x, input.x)],
      emits: ({ input }) => [
        Transition.emit('Box', { box: Rec.make(RecBox, { items: input.items }) }),
      ],
    })
    const compiledEmitRec = Compile.transition(EmitRec)
    const { fn: loweredEmitRec } = await printed(compiledEmitRec)

    const findReads = Graph.readsOf(findOverWrite, {
      state: State,
      input: Option.getOrThrow(Parent.transitions.SetX.inputSchema),
    })
    const findFlat = Expr.reads(findOverWrite)
    const liftReads = Transition.footprint(LiftedSetX).reads

    let writeCheckTrials = 0
    let recMakeTrials = 0
    let setReplayTrials = 0
    // What the reads compared answered: a comparison of two refusals sees no value.
    const found = { value: 0, null: 0, refused: 0 }
    const lifted = { stepped: 0, refused: 0 }
    const made = { boxed: 0, plain: 0 }

    for (let trial = 0; trial < 40; trial++) {
      const s0: typeof State.Type = {
        rows: Keyed.make(Rows, [
          {
            id: 'a',
            sub: nextInt(2) === 0 ? { x: nextInt(10) } : null,
            tags: new Set([1, 2 + nextInt(4)]),
            flag: true,
          },
          {
            id: 'b',
            sub: { x: nextInt(10) },
            tags: new Set([5 + nextInt(4)]),
            flag: false,
          },
        ]),
        other: nextInt(20),
      }
      const atStart = evalNode(Path.nodeOf(findOverWrite), {
        state: s0,
        input: { id: 'a', n: 5 },
        supplied: {},
      })
      found[Node.isRefusal(atStart) ? 'refused' : atStart === null ? 'null' : 'value']++
      const liftedAtStart = Transition.step(LiftedSetX, s0, { id: 'a', n: 5 })
      lifted[Result.isSuccess(liftedAtStart) ? 'stepped' : 'refused']++

      for (const [writes, stepped] of [
        [Transition.footprint(ClearSubA).writes, Transition.step(ClearSubA, s0, {})],
        [Transition.footprint(SetOther).writes, Transition.step(SetOther, s0, { v: trial })],
      ] as const) {
        if (Result.isFailure(stepped)) continue
        const s1 = stepped.success.state
        if (Graph.disjoint(writes, findReads)) {
          expect(
            evalNode(Path.nodeOf(findOverWrite), {
              state: s1,
              input: { id: 'a', n: 5 },
              supplied: {},
            }),
          ).toEqual(
            evalNode(Path.nodeOf(findOverWrite), {
              state: s0,
              input: { id: 'a', n: 5 },
              supplied: {},
            }),
          )
        }
        if (!Graph.writesOverlapReads(writes, readsAt(Graph.Root.Env, findFlat))) {
          expect(
            evalNode(Path.nodeOf(findOverWrite), {
              state: s1,
              input: { id: 'a', n: 5 },
              supplied: {},
            }),
          ).toEqual(
            evalNode(Path.nodeOf(findOverWrite), {
              state: s0,
              input: { id: 'a', n: 5 },
              supplied: {},
            }),
          )
        }
        if (Graph.disjoint(writes, liftReads)) {
          expect(Result.isSuccess(Transition.step(LiftedSetX, s1, { id: 'a', n: 5 }))).toBe(
            Result.isSuccess(Transition.step(LiftedSetX, s0, { id: 'a', n: 5 })),
          )
        }
        writeCheckTrials++
      }

      const dup = nextInt(2) === 0
      const recInput = {
        items: dup
          ? [
              { id: 'k', v: trial },
              { id: 'k', v: trial + 1 },
            ]
          : [
              { id: 'k1', v: trial },
              { id: 'k2', v: trial + 1 },
            ],
        x: trial,
      }
      const rIn = compiledEmitRec({ x: 0 }, recInput)
      const rOut = loweredEmitRec({ x: 0 }, recInput)
      expect(rOut.ok).toBe(rIn.ok)
      expect(rIn.ok).toBe(true)
      for (const result of [rIn, rOut]) {
        if (!result.ok) throw Error('an emitted value is a term')
        const items = result.emitted[0]!.box.items
        expect(items).toEqual(recInput.items)
      }
      made[dup ? 'plain' : 'boxed']++
      recMakeTrials++

      for (const [stepRes, obsRes] of [
        [
          Transition.step(RenameFlag, s0, { nextId: `r${trial}` }),
          Machine.stepObserved(RenameFlag, s0, { nextId: `r${trial}` }),
        ],
        [
          Transition.step(AppendRow, s0, { id: `n${trial}`, t: trial }),
          Machine.stepObserved(AppendRow, s0, { id: `n${trial}`, t: trial }),
        ],
        [
          Transition.step(InsertRow, s0, { id: `i${trial}`, t: trial }),
          Machine.stepObserved(InsertRow, s0, { id: `i${trial}`, t: trial }),
        ],
        [
          Transition.step(SetAtRow, s0, { id: `s${trial}`, t: trial }),
          Machine.stepObserved(SetAtRow, s0, { id: `s${trial}`, t: trial }),
        ],
      ] as const) {
        const expected = Result.getOrThrow(stepRes).state.rows.toArray()
        const obs = Result.getOrThrow(obsRes)
        const jsonWrites = decodeWrites(JSON.parse(JSON.stringify(obs.writes)))
        for (const receipt of [obs.writes, jsonWrites]) {
          const repI = Machine.applyObserved(s0, receipt).rows.toArray()
          const repL = LoweredObserved.applyObserved(s0, receipt).rows.toArray()
          expect(repI).toEqual(expected)
          expect(repL).toEqual(expected)
          for (const row of repI) expect(row.tags).toBeInstanceOf(Set)
          for (const row of repL) expect(row.tags).toBeInstanceOf(Set)
        }
        setReplayTrials++
      }
    }

    expect(writeCheckTrials).toBe(80)
    expect(recMakeTrials).toBe(40)
    expect(setReplayTrials).toBe(160)
    // Each a little under what this seed draws.
    for (const [answers, least] of [
      [found, { value: 16, refused: 19 }],
      [lifted, { stepped: 16, refused: 19 }],
      [made, { boxed: 23, plain: 12 }],
    ] as const)
      for (const [kind, floor] of Object.entries(least))
        expect(
          Reflect.get(answers, kind),
          `${kind} of ${JSON.stringify(answers)}`,
        ).toBeGreaterThanOrEqual(floor)
  })
})
