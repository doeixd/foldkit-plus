/**
 * Regression tests for the fourth footprint soundness pass (2026-12-06, H1 & H3).
 * `pnpm mutate packages/metakit/test/soundness-footprints4.mutations.ts`.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Opt, Ord, Path, Sets, Transition, Verdict } from '@doeixd/metakit'
import { Text } from '@doeixd/metakit/domain'
import * as Graph from '@doeixd/metakit/graph'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Node from '@doeixd/metakit/node'
import * as Pairs from '@doeixd/metakit/pairs'
import { wrap } from '../src/ops/core.js'
import { evalNode } from '../src/ops/eval.js'
import { readsOfNode } from '../src/ops/reads.js'
import { containsKeyedOrSet } from '../src/writeHolds.js'
import { writePlanOf } from '../src/writeHoldsOf.js'
import { readsAt, writesAt } from './footprintRoots.js'

describe('H1: Graph.readsOf covers key-field reads for Arr.with and inner key-changing patches', () => {
  const Row = Schema.Struct({
    id: Text.wellFormed,
    code: Text.wellFormed,
    qty: Schema.Int,
    flag: Schema.Boolean,
  })
  const ById = Arr.keyed(Row, r => r.id)
  const ByCode = Arr.keyed(Row, r => r.code)
  const GridRow = Schema.Struct({
    org: Text.wellFormed,
    seq: Schema.Int,
    qty: Schema.Int,
    flag: Schema.Boolean,
  })
  const GridTuple = Arr.keyed(
    GridRow,
    Key.by(r => [r.org, r.seq] as const),
  )
  const GridStruct = Arr.keyed(
    GridRow,
    Key.by(r => ({ org: r.org, seq: r.seq })),
  )
  const Group = Schema.Struct({ gid: Text.wellFormed, items: ById })
  const Groups = Arr.keyed(Group, g => g.gid)
  const State = Schema.Struct({
    rows: ById,
    byCode: ByCode,
    plain: Schema.Array(Row),
    optRows: Schema.Option(ById),
    optUnionRows: Schema.Option(Schema.Union([ById, ByCode])),
    unionRows: Schema.Union([ById, ByCode]),
    mixedUnion: Schema.Union([ById, Schema.Array(Row)]),
    grid: GridTuple,
    gridStruct: GridStruct,
    groups: Groups,
    rep: Row,
    gridRep: GridRow,
    flag: Schema.Boolean,
    mode: Schema.Literals(['A', 'B']),
  })
  const p = Path.from(State)

  it('covers key-field reads for Arr.count(Arr.with(keyedList, ...)) and preserves non-key precision', () => {
    const term = Arr.count(Arr.with(p.rows, 0, p.rep), r => r.flag)
    const reads = Graph.readsOf(term, State)

    const s0 = {
      rows: Keyed.make(ById, [
        { id: 'a', code: 'c1', qty: 1, flag: false },
        { id: 'b', code: 'c2', qty: 2, flag: true },
      ]),
      rep: { id: 'b', code: 'c3', qty: 9, flag: true },
    }
    const s1 = {
      rows: Keyed.make(ById, [
        { id: 'a', code: 'c1', qty: 1, flag: false },
        { id: 'c', code: 'c2', qty: 2, flag: true },
      ]),
      rep: { id: 'b', code: 'c3', qty: 9, flag: true },
    }
    const v0 = evalNode(term.node, s0)
    const v1 = evalNode(term.node, s1)
    expect(v0).toBe(2)
    expect(v1).toBe(2)

    expect(Graph.access(reads, Path.make(['rows', '1', 'id']), State)).toEqual(Graph.Access.May())
    expect(
      Graph.disjoint({ root: Graph.Root.State, must: [['rows', '1', 'id']], may: [] }, reads),
    ).toBe(false)
    // Key reads from Arr.with are May, not Must (empty or null list refuses/returns null without reading row keys).
    expect(reads.must).not.toContainEqual(['rows', '*', 'id'])
    // Non-key unread field stays Untouched and disjoint.
    expect(Graph.access(reads, Path.make(['rows', '1', 'qty']), State)).toEqual(
      Graph.Access.Untouched(),
    )
    expect(
      Graph.disjoint({ root: Graph.Root.State, must: [['rows', '1', 'qty']], may: [] }, reads),
    ).toBe(true)
  })

  it('covers key-field reads across every unpinned fold over Arr.with', () => {
    const withList = Arr.with(p.rows, 0, p.rep)
    const folds = [
      Arr.count(withList, r => r.flag),
      Arr.sum(withList, r => r.qty),
      Arr.min(withList, r => r.qty),
      Arr.max(withList, r => r.qty),
      Arr.any(withList, r => r.flag),
      Arr.every(withList, r => r.flag),
      Arr.find(
        withList,
        r => r.flag,
        r => r.qty,
      ),
    ]
    for (const term of folds) {
      const reads = Graph.readsOf(term, State)
      expect(Graph.access(reads, Path.make(['rows', '1', 'id']), State)).toEqual(Graph.Access.May())
      expect(
        Graph.disjoint({ root: Graph.Root.State, must: [['rows', '1', 'id']], may: [] }, reads),
      ).toBe(false)
    }
  })

  it('covers every key part for structured tuple and struct Key.by lists under Arr.with', () => {
    const tupleTerm = Arr.count(Arr.with(p.grid, 0, p.gridRep), r => r.flag)
    const tupleReads = Graph.readsOf(tupleTerm, State)
    expect(Graph.access(tupleReads, Path.make(['grid', '1', 'org']), State)).toEqual(
      Graph.Access.May(),
    )
    expect(Graph.access(tupleReads, Path.make(['grid', '1', 'seq']), State)).toEqual(
      Graph.Access.May(),
    )
    expect(
      Graph.disjoint({ root: Graph.Root.State, must: [['grid', '1', 'org']], may: [] }, tupleReads),
    ).toBe(false)
    expect(
      Graph.disjoint({ root: Graph.Root.State, must: [['grid', '1', 'seq']], may: [] }, tupleReads),
    ).toBe(false)
    expect(Graph.access(tupleReads, Path.make(['grid', '1', 'qty']), State)).toEqual(
      Graph.Access.Untouched(),
    )

    const structTerm = Arr.count(Arr.with(p.gridStruct, 0, p.gridRep), r => r.flag)
    const structReads = Graph.readsOf(structTerm, State)
    expect(Graph.access(structReads, Path.make(['gridStruct', '1', 'org']), State)).toEqual(
      Graph.Access.May(),
    )
    expect(Graph.access(structReads, Path.make(['gridStruct', '1', 'seq']), State)).toEqual(
      Graph.Access.May(),
    )
    expect(Graph.access(structReads, Path.make(['gridStruct', '1', 'qty']), State)).toEqual(
      Graph.Access.Untouched(),
    )
  })

  it('covers key-field reads through If, Match, null.coalesce, union lists, keep, nested folds, and untyped paths', () => {
    // Mixed keyed + plain If: keyed arm emits key read, plain arm stays precise.
    const ifMixed = Arr.count(
      Arr.with(Expr.when(p.flag, { then: p.rows, else: p.plain }), 0, p.rep),
      r => r.flag,
    )
    const ifMixedReads = Graph.readsOf(ifMixed, State)
    expect(
      Graph.disjoint(
        { root: Graph.Root.State, must: [['rows', '1', 'id']], may: [] },
        ifMixedReads,
      ),
    ).toBe(false)
    expect(
      Graph.disjoint(
        { root: Graph.Root.State, must: [['plain', '1', 'id']], may: [] },
        ifMixedReads,
      ),
    ).toBe(true)

    // Differently keyed branches in If: each branch emits its own key field.
    const ifTwoKeys = Arr.count(
      Arr.with(Expr.when(p.flag, { then: p.rows, else: p.byCode }), 0, p.rep),
      r => r.flag,
    )
    const ifTwoKeysReads = Graph.readsOf(ifTwoKeys, State)
    expect(
      Graph.disjoint(
        { root: Graph.Root.State, must: [['rows', '1', 'id']], may: [] },
        ifTwoKeysReads,
      ),
    ).toBe(false)
    expect(
      Graph.disjoint(
        { root: Graph.Root.State, must: [['byCode', '1', 'code']], may: [] },
        ifTwoKeysReads,
      ),
    ).toBe(false)
    expect(
      Graph.disjoint(
        { root: Graph.Root.State, must: [['byCode', '1', 'id']], may: [] },
        ifTwoKeysReads,
      ),
    ).toBe(true)

    // Match over keyed vs plain.
    const matchTerm = Arr.count(
      Arr.with(Expr.match(p.mode, { A: p.rows, B: p.plain }), 0, p.rep),
      r => r.flag,
    )
    expect(
      Graph.disjoint(
        { root: Graph.Root.State, must: [['rows', '1', 'id']], may: [] },
        Graph.readsOf(matchTerm, State),
      ),
    ).toBe(false)

    // null.coalesce (Opt.getOrElse) over Option(Keyed) with plain fallback, and Option(Union([ById, ByCode])).
    const coalesceTerm = Arr.count(
      Arr.with(Opt.getOrElse(p.optRows, p.plain), 0, p.rep),
      r => r.flag,
    )
    expect(
      Graph.disjoint(
        { root: Graph.Root.State, must: [['optRows', '1', 'id']], may: [] },
        Graph.readsOf(coalesceTerm, State),
      ),
    ).toBe(false)
    expect(
      Graph.disjoint(
        { root: Graph.Root.State, must: [['optRows', '1', 'qty']], may: [] },
        Graph.readsOf(coalesceTerm, State),
      ),
    ).toBe(true)

    const optUnionTerm = Arr.count(Arr.with(p.optUnionRows, 0, p.rep), r => r.flag)
    const optUnionReads = Graph.readsOf(optUnionTerm, State)
    expect(
      Graph.disjoint(
        { root: Graph.Root.State, must: [['optUnionRows', '1', 'id']], may: [] },
        optUnionReads,
      ),
    ).toBe(false)
    expect(
      Graph.disjoint(
        { root: Graph.Root.State, must: [['optUnionRows', '1', 'code']], may: [] },
        optUnionReads,
      ),
    ).toBe(false)
    expect(
      Graph.disjoint(
        { root: Graph.Root.State, must: [['optUnionRows', '1', 'qty']], may: [] },
        optUnionReads,
      ),
    ).toBe(true)

    // Union of differently keyed lists and union of keyed + plain list.
    const unionTerm = Arr.count(Arr.with(p.unionRows, 0, p.rep), r => r.flag)
    const unionReads = Graph.readsOf(unionTerm, State)
    expect(
      Graph.disjoint(
        { root: Graph.Root.State, must: [['unionRows', '1', 'id']], may: [] },
        unionReads,
      ),
    ).toBe(false)
    expect(
      Graph.disjoint(
        { root: Graph.Root.State, must: [['unionRows', '1', 'code']], may: [] },
        unionReads,
      ),
    ).toBe(false)
    expect(
      Graph.disjoint(
        { root: Graph.Root.State, must: [['unionRows', '1', 'qty']], may: [] },
        unionReads,
      ),
    ).toBe(true)

    const mixedUnionTerm = Arr.count(Arr.with(p.mixedUnion, 0, p.rep), r => r.flag)
    expect(
      Graph.disjoint(
        { root: Graph.Root.State, must: [['mixedUnion', '1', 'id']], may: [] },
        Graph.readsOf(mixedUnionTerm, State),
      ),
    ).toBe(false)

    // Arr.with over Arr.keep(keyedList).
    const keptTerm = Arr.count(
      Arr.with(
        Arr.keep(p.rows, r => Ord.gt(r.qty, 0)),
        0,
        p.rep,
      ),
      r => r.flag,
    )
    expect(
      Graph.disjoint(
        { root: Graph.Root.State, must: [['rows', '1', 'id']], may: [] },
        Graph.readsOf(keptTerm, State),
      ),
    ).toBe(false)

    // Nested fold with Arr.with on a bound inner keyed list.
    const nestedTerm = Arr.sum(p.groups, g => Arr.count(Arr.with(g.items, 0, p.rep), r => r.flag))
    const nestedReads = Graph.readsOf(nestedTerm, State)
    expect(
      Graph.disjoint(
        { root: Graph.Root.State, must: [['groups', '0', 'items', '1', 'id']], may: [] },
        nestedReads,
      ),
    ).toBe(false)
    expect(
      Graph.disjoint(
        { root: Graph.Root.State, must: [['groups', '0', 'items', '1', 'qty']], may: [] },
        nestedReads,
      ),
    ).toBe(true)

    // Untyped synthetic Path (ast: Option.none()) inside Arr.with conservatively covers the whole list.
    const rawPath = wrap<typeof State.Type, ReadonlyArray<typeof Row.Type>>(
      Node.Path({ segments: ['rows'], ast: Option.none() }),
    )
    const untypedTerm = Arr.count(Arr.with(rawPath, 0, p.rep), r => r.flag)
    expect(
      Graph.disjoint(
        { root: Graph.Root.State, must: [['rows', '1', 'id']], may: [] },
        Graph.readsOf(untypedTerm, State),
      ),
    ).toBe(false)
  })

  it('covers key-field reads for inner key-changing Rows(patch) in both Graph.readsOf and Expr.reads', () => {
    const renameWhere = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.patchWhere(
          state.rows,
          r => r.flag,
          () => ({ id: 'b' }),
        ),
      ],
    })
    const innerPatch = renameWhere.writes[0]!.value.node
    if (!Node.$is('Rows')(innerPatch)) throw new Error('expected Rows node')

    // Direct inner key-changing patch inside an unpinned fold: Expr.reads (ops/reads.ts) must also cover `id`.
    const outerDirect = Arr.count(
      wrap<{ readonly state: typeof State.Type }, ReadonlyArray<typeof Row.Type>>(innerPatch),
      r => Ord.gt(r.qty, 0),
    )
    const s0 = {
      state: {
        rows: Keyed.make(ById, [
          { id: 'a', code: 'c1', qty: 1, flag: true },
          { id: 'b', code: 'c2', qty: 2, flag: false },
        ]),
      },
    }
    const s1 = {
      state: {
        rows: Keyed.make(ById, [
          { id: 'a', code: 'c1', qty: 1, flag: true },
          { id: 'c', code: 'c2', qty: 2, flag: false },
        ]),
      },
    }
    expect(evalNode(outerDirect.node, s0)).toBe(2)
    expect(evalNode(outerDirect.node, s1)).toBe(2)
    expect(
      Graph.disjoint(
        { root: Graph.Root.Env, must: [['state', 'rows', '1', 'id']], may: [] },
        Graph.readsOf(outerDirect, { state: State }),
      ),
    ).toBe(false)
    expect(
      Graph.writesOverlapReads(
        writesAt(Graph.Root.Env, ['state', 'rows', '1', 'id']),
        readsAt(Graph.Root.Env, Expr.reads(outerDirect)),
      ),
    ).toBe(true)
    expect(
      Graph.writesOverlapReads(
        writesAt(Graph.Root.Env, ['state', 'rows', '1', 'id']),
        readsAt(Graph.Root.Env, readsOfNode(outerDirect.node)),
      ),
    ).toBe(true)

    // Mixed keyed + plain If feeding an inner key-changing patch inside an unpinned fold.
    const $ = Path.forEnv({ state: State })
    const mixedPatch = Node.Rows({
      ...innerPatch,
      over: Node.RowsOver.List({
        list: Expr.when($.state.flag, { then: $.state.rows, else: $.state.plain }).node,
      }),
    })
    const outerMixed = Arr.count(
      wrap<{ readonly state: typeof State.Type }, ReadonlyArray<typeof Row.Type>>(mixedPatch),
      r => Ord.gt(r.qty, 0),
    )
    expect(
      Graph.disjoint(
        { root: Graph.Root.Env, must: [['state', 'rows', '1', 'id']], may: [] },
        Graph.readsOf(outerMixed, { state: State }),
      ),
    ).toBe(false)
    expect(
      Graph.writesOverlapReads(
        writesAt(Graph.Root.Env, ['state', 'rows', '1', 'id']),
        readsAt(Graph.Root.Env, Expr.reads(outerMixed)),
      ),
    ).toBe(true)
  })
})

describe('H3: Pairs.commutes and Pairs.idempotent check any keyed hold reachable in a patched row field', () => {
  const Item = Schema.Struct({ iid: Text.wellFormed, v: Schema.Int })
  const Items = Arr.keyed(Item, i => i.iid)
  const SubItems = Arr.keyed(Item, i => i.iid)
  const NestedItem = Schema.Struct({
    iid: Text.wellFormed,
    dict: Schema.Record(Schema.String, SubItems),
  })
  const NestedItems = Arr.keyed(NestedItem, i => i.iid)
  const PlainNestedItem = Schema.Struct({
    iid: Text.wellFormed,
    dict: Schema.Record(Schema.String, Schema.Array(Item)),
  })
  const PlainNestedItems = Arr.keyed(PlainNestedItem, i => i.iid)

  const VarWithDict = Schema.TaggedStruct('WithDict', {
    dict: Schema.Record(Schema.String, Items),
  })
  const VarPlain = Schema.TaggedStruct('Plain', { n: Schema.Int })
  const DictVariant = Schema.Union([VarWithDict, VarPlain])

  const StructWithRestItems = Schema.StructWithRest(Schema.Struct({ primary: Items }), [
    Schema.Record(Schema.String, Items),
  ])

  // One Schema for a field and the input written to it: each step checks the state it leaves
  // (W12 item 66), and `Pairs.commutes` knows a value passes that check where it was read
  // from a field of the very Schema it is written under.
  const PlainDict = Schema.Record(Schema.String, Schema.Array(Item))
  const OptIntDict = Schema.Record(Schema.String, Schema.Option(Schema.Int))
  const SetDict = Schema.Record(Schema.String, Sets.of(Schema.Int))

  const Row = Schema.Struct({
    id: Text.wellFormed,
    flag: Schema.Boolean,
    dict: Schema.Record(Schema.String, Items),
    optDict: Schema.Option(Schema.Record(Schema.String, Items)),
    nullDict: Schema.NullOr(Schema.Record(Schema.String, Items)),
    dictOpt: Schema.Record(Schema.String, Schema.Option(Items)),
    tupDict: Schema.Tuple([Schema.Int, Schema.Record(Schema.String, Items)]),
    arrDict: Schema.Array(Schema.Record(Schema.String, Items)),
    varDict: DictVariant,
    restStruct: StructWithRestItems,
    nestedItems: NestedItems,
    plainDict: PlainDict,
    optIntDict: OptIntDict,
    setDict: SetDict,
    optItems: Schema.Option(Items),
  })
  const Rows = Arr.keyed(Row, r => r.id)
  const State = Schema.Struct({ rows: Rows, plainRows: Schema.Array(Row) })

  const RemoveX = Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.remove(state.rows, 'x')],
  })

  const emptyRow = (): typeof Row.Type => ({
    id: 'x',
    flag: true,
    dict: {},
    optDict: Option.none(),
    nullDict: null,
    dictOpt: {},
    tupDict: [0, {}],
    arrDict: [],
    varDict: { _tag: 'Plain', n: 0 },
    restStruct: { primary: Keyed.empty(Items) },
    nestedItems: Keyed.empty(NestedItems),
    plainDict: {},
    optIntDict: {},
    setDict: {},
    optItems: Option.none(),
  })

  const dupItems = [
    { iid: '1', v: 1 },
    { iid: '1', v: 2 },
  ] as const

  // Asked alone: the verdicts below are Unknown for a second reason too.
  it.each([
    ['an Option', Row.fields.optItems, true],
    ['a NullOr', Row.fields.nullDict, true],
    ['a tuple', Row.fields.tupDict, true],
    ['a list', Row.fields.arrDict, true],
    ['a tagged union', Row.fields.varDict, true],
    ['a set in a record', Row.fields.setDict, true],
    ['no keyed list in a record', Row.fields.optIntDict, false],
  ])('finds a keyed list or a set in %s', (_, schema, want) => {
    const plan = writePlanOf(schema.ast, [])
    expect(Option.exists(plan, ({ writeHolds }) => containsKeyedOrSet(writeHolds.held))).toBe(want)
  })

  it('refuses Verdict.True for patch assigning a Path to Schema.Record(String, Arr.keyed) beside remove (minimal counterexample)', () => {
    const PatchDict = Transition.make({
      state: State,
      input: Schema.Struct({ badDict: Schema.Record(Schema.String, Schema.Array(Item)) }),
      apply: ({ state, input }) => [
        // @ts-expect-error: deliberately assigning an unkeyed record to verify Pairs.commutes refuses True
        Transition.patch(state.rows, 'x', () => ({ dict: input.badDict })),
      ],
    })

    const s0: typeof State.Type = { rows: Keyed.make(Rows, [emptyRow()]), plainRows: [] }
    const inp = { badDict: { k: [...dupItems] } }
    const ab = Result.flatMap(Transition.step(PatchDict, s0, inp), r =>
      Transition.step(RemoveX, r.state, {}),
    )
    const ba = Result.flatMap(Transition.step(RemoveX, s0, {}), r =>
      Transition.step(PatchDict, r.state, inp),
    )
    expect(Result.isFailure(ab)).toBe(true)
    expect(Result.isSuccess(ba)).toBe(true)

    expect(Verdict.isUnknown(Pairs.commutes(PatchDict, RemoveX))).toBe(true)
    expect(Verdict.isUnknown(Pairs.commutes(RemoveX, PatchDict))).toBe(true)
  })

  it('refuses Verdict.True across Option, NullOr, tuples, arrays, tagged unions, StructWithRest, nested keyed rows, and plain outer lists', () => {
    const PatchOptDict = Transition.make({
      state: State,
      input: Schema.Struct({
        bad: Schema.Option(Schema.Record(Schema.String, Schema.Array(Item))),
      }),
      apply: ({ state, input }) => [
        // @ts-expect-error: deliberately assigning an Option of unkeyed record to verify Pairs.commutes refuses True
        Transition.patch(state.rows, 'x', () => ({ optDict: input.bad })),
      ],
    })
    const PatchNullDict = Transition.make({
      state: State,
      input: Schema.Struct({
        bad: Schema.NullOr(Schema.Record(Schema.String, Schema.Array(Item))),
      }),
      apply: ({ state, input }) => [
        // @ts-expect-error: deliberately assigning a NullOr of unkeyed record to verify Pairs.commutes refuses True
        Transition.patch(state.rows, 'x', () => ({ nullDict: input.bad })),
      ],
    })
    const PatchDictOpt = Transition.make({
      state: State,
      input: Schema.Struct({
        bad: Schema.Record(Schema.String, Schema.Option(Schema.Array(Item))),
      }),
      apply: ({ state, input }) => [
        // @ts-expect-error: deliberately assigning a record of Option unkeyed arrays to verify Pairs.commutes refuses True
        Transition.patch(state.rows, 'x', () => ({ dictOpt: input.bad })),
      ],
    })
    const PatchTupDict = Transition.make({
      state: State,
      input: Schema.Struct({
        bad: Schema.Tuple([Schema.Int, Schema.Record(Schema.String, Schema.Array(Item))]),
      }),
      apply: ({ state, input }) => [
        // @ts-expect-error: deliberately assigning a tuple holding an unkeyed record to verify Pairs.commutes refuses True
        Transition.patch(state.rows, 'x', () => ({ tupDict: input.bad })),
      ],
    })
    const PatchArrDict = Transition.make({
      state: State,
      input: Schema.Struct({
        bad: Schema.Array(Schema.Record(Schema.String, Schema.Array(Item))),
      }),
      apply: ({ state, input }) => [
        // @ts-expect-error: deliberately assigning an array of unkeyed records to verify Pairs.commutes refuses True
        Transition.patch(state.rows, 'x', () => ({ arrDict: input.bad })),
      ],
    })
    const BadVariant = Schema.Union([
      Schema.TaggedStruct('WithDict', {
        dict: Schema.Record(Schema.String, Schema.Array(Item)),
      }),
      VarPlain,
    ])
    const PatchVarDict = Transition.make({
      state: State,
      input: Schema.Struct({ bad: BadVariant }),
      apply: ({ state, input }) => [
        // @ts-expect-error: deliberately assigning a variant holding an unkeyed record to verify Pairs.commutes refuses True
        Transition.patch(state.rows, 'x', () => ({ varDict: input.bad })),
      ],
    })
    const PatchRestStruct = Transition.make({
      state: State,
      input: Schema.Struct({
        bad: Schema.StructWithRest(Schema.Struct({ primary: Schema.Array(Item) }), [
          Schema.Record(Schema.String, Schema.Array(Item)),
        ]),
      }),
      apply: ({ state, input }) => [
        // @ts-expect-error: deliberately assigning an unkeyed StructWithRest to verify Pairs.commutes refuses True
        Transition.patch(state.rows, 'x', () => ({ restStruct: input.bad })),
      ],
    })
    const PatchNestedKeyed = Transition.make({
      state: State,
      input: Schema.Struct({ bad: PlainNestedItems }),
      apply: ({ state, input }) => [
        // @ts-expect-error: same outer key field `iid`, but row holds unkeyed `dict` records that must be rebuilt as keyed
        Transition.patch(state.rows, 'x', () => ({ nestedItems: input.bad })),
      ],
    })
    const PatchPlainListDict = Transition.make({
      state: State,
      input: Schema.Struct({ badDict: Schema.Record(Schema.String, Schema.Array(Item)) }),
      apply: ({ state, input }) => [
        // @ts-expect-error: deliberately assigning an unkeyed record on a plain outer list to verify Pairs.commutes refuses True
        Transition.patch(state.plainRows, 'x', () => ({ dict: input.badDict })),
      ],
    })
    const RemovePlainX = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.remove(state.plainRows, 'x')],
    })

    expect(Verdict.isUnknown(Pairs.commutes(PatchOptDict, RemoveX))).toBe(true)
    expect(Verdict.isUnknown(Pairs.commutes(PatchNullDict, RemoveX))).toBe(true)
    expect(Verdict.isUnknown(Pairs.commutes(PatchDictOpt, RemoveX))).toBe(true)
    expect(Verdict.isUnknown(Pairs.commutes(PatchTupDict, RemoveX))).toBe(true)
    expect(Verdict.isUnknown(Pairs.commutes(PatchArrDict, RemoveX))).toBe(true)
    expect(Verdict.isUnknown(Pairs.commutes(PatchVarDict, RemoveX))).toBe(true)
    expect(Verdict.isUnknown(Pairs.commutes(PatchRestStruct, RemoveX))).toBe(true)
    expect(Verdict.isUnknown(Pairs.commutes(PatchNestedKeyed, RemoveX))).toBe(true)
    expect(Verdict.isUnknown(Pairs.commutes(PatchPlainListDict, RemovePlainX))).toBe(true)

    // Verify nested keyed-row refusal actually occurs when outer key matches but inner record duplicates.
    const s0: typeof State.Type = { rows: Keyed.make(Rows, [emptyRow()]), plainRows: [] }
    const badNestedInput = {
      bad: Keyed.make(PlainNestedItems, [{ iid: 'n1', dict: { k: [...dupItems] } }]),
    }
    const ab = Result.flatMap(Transition.step(PatchNestedKeyed, s0, badNestedInput), r =>
      Transition.step(RemoveX, r.state, {}),
    )
    const ba = Result.flatMap(Transition.step(RemoveX, s0, {}), r =>
      Transition.step(PatchNestedKeyed, r.state, badNestedInput),
    )
    expect(Result.isFailure(ab)).toBe(true)
    expect(Result.isSuccess(ba)).toBe(true)

    // The outer key agrees, so only the lists inside a row say that a second run may refuse.
    const PatchToggleNested = Transition.make({
      state: State,
      input: Schema.Struct({ bad: PlainNestedItems }),
      apply: ({ state, input }) => [
        Transition.patchWhere(
          state.rows,
          r => r.flag,
          // @ts-expect-error: same outer key field `iid`, but row holds unkeyed `dict` records
          () => ({ flag: false, nestedItems: input.bad }),
        ),
      ],
    })
    expect(Verdict.isUnknown(Pairs.idempotent(PatchToggleNested))).toBe(true)

    // Pairs.idempotent also catches record-keyed refusal when a patch modifies its selection field.
    const PatchToggleDict = Transition.make({
      state: State,
      input: Schema.Struct({ badDict: Schema.Record(Schema.String, Schema.Array(Item)) }),
      apply: ({ state, input }) => [
        Transition.patchWhere(
          state.rows,
          r => r.flag,
          // @ts-expect-error: deliberately assigning an unkeyed record to verify Pairs.idempotent refuses True
          () => ({ flag: false, dict: input.badDict }),
        ),
      ],
    })
    expect(Verdict.isUnknown(Pairs.idempotent(PatchToggleDict))).toBe(true)
  })

  it('refuses Verdict.True when patchWhere renames a key on a union list containing a keyed member', () => {
    const SmallRow = Schema.Struct({
      id: Text.wellFormed,
      other: Schema.Boolean,
      qty: Schema.Int,
    })
    const SmallKeyed = Arr.keyed(SmallRow, r => r.id)
    const UnionState = Schema.Struct({
      rows: Schema.Union([SmallKeyed, Schema.Array(SmallRow)]),
    })
    const RenameUnion = Transition.make({
      state: UnionState,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.patchWhere(
          state.rows,
          () => true,
          () => ({ id: 'y' }),
        ),
      ],
    })
    const SetQtyUnion = Transition.make({
      state: UnionState,
      input: Schema.Struct({ q: Schema.Int }),
      apply: ({ state, input }) => [
        Transition.patchWhere(
          state.rows,
          () => true,
          () => ({ qty: input.q }),
        ),
      ],
    })
    const RemoveOther = Transition.make({
      state: UnionState,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.removeWhere(state.rows, r => r.other)],
    })
    const s0 = {
      rows: Keyed.make(SmallKeyed, [
        { id: 'x', other: false, qty: 1 },
        { id: 'y', other: true, qty: 2 },
      ]),
    }
    const ab = Result.flatMap(Transition.step(RenameUnion, s0, {}), r =>
      Transition.step(RemoveOther, r.state, {}),
    )
    const ba = Result.flatMap(Transition.step(RemoveOther, s0, {}), r =>
      Transition.step(RenameUnion, r.state, {}),
    )
    expect(Result.isFailure(ab)).toBe(true)
    expect(Result.isSuccess(ba)).toBe(true)
    const reasonOf = (verdict: Verdict.Verdict<never>) =>
      Verdict.isUnknown(verdict) ? verdict.reason : 'decided'
    // The rename is caught by the key rule; a qty write is not. Each step checks the state it
    // leaves (W12 item 66), and a union's choice of member reads the whole list, so the qty
    // pair owes a walk too, for that check alone.
    expect(reasonOf(Pairs.commutes(RenameUnion, RemoveOther))).toContain('do not decide')
    expect(reasonOf(Pairs.commutes(SetQtyUnion, RemoveOther))).toBe(
      'a check over "rows" reads what both write',
    )
  })

  it('keeps Verdict.True for non-keyed Records (plain Array, Option, Sets.of) and matching Option(Keyed) paths', () => {
    const PatchPlainDict = Transition.make({
      state: State,
      input: Schema.Struct({ d: PlainDict }),
      apply: ({ state, input }) => [
        Transition.patch(state.rows, 'x', () => ({ plainDict: input.d })),
      ],
    })
    const PatchOptIntDict = Transition.make({
      state: State,
      input: Schema.Struct({ d: OptIntDict }),
      apply: ({ state, input }) => [
        Transition.patch(state.rows, 'x', () => ({ optIntDict: input.d })),
      ],
    })
    const PatchSetDict = Transition.make({
      state: State,
      input: Schema.Struct({ d: SetDict }),
      apply: ({ state, input }) => [
        Transition.patch(state.rows, 'x', () => ({ setDict: input.d })),
      ],
    })
    const PatchMatchingOptItems = Transition.make({
      state: State,
      input: Schema.Struct({ good: Schema.Option(Items) }),
      apply: ({ state, input }) => [
        Transition.patch(state.rows, 'x', () => ({ optItems: input.good })),
      ],
    })
    const PatchNullDict = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.patch(state.rows, 'x', () => ({ nullDict: null }))],
    })

    expect(Verdict.isTrue(Pairs.commutes(PatchPlainDict, RemoveX))).toBe(true)
    expect(Verdict.isTrue(Pairs.commutes(PatchOptIntDict, RemoveX))).toBe(true)
    // Sets.of is a held list whose decode can refuse, so Record(String, Sets.of) is kept Unknown beside remove.
    expect(Verdict.isUnknown(Pairs.commutes(PatchSetDict, RemoveX))).toBe(true)
    expect(Verdict.isTrue(Pairs.commutes(PatchMatchingOptItems, RemoveX))).toBe(true)
    expect(Verdict.isTrue(Pairs.commutes(PatchNullDict, RemoveX))).toBe(true)
  })
})
