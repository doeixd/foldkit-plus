/**
 * Regression tests for the footprint soundness pass (2026-12-06, H1-H7).
 * `pnpm mutate packages/metakit/test/soundness-footprints.mutations.ts`.
 */
import { rmSync, writeFileSync } from 'node:fs'
import { testFolder } from './support/testFolder.js'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Equal, Option, Result, Schema } from 'effect'
import { afterAll, describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Ord, Path, Rec, Sets, Transition, Verdict } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import { Text } from '@doeixd/metakit/domain'
import * as Graph from '@doeixd/metakit/graph'
import * as Kept from '@doeixd/metakit/kept'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import { RecItem, RecItems, emittedRows, expectEmittedRows } from './support/emittedKeyed.js'
import * as Lowered from '@doeixd/metakit/lowered'
import * as LoweredObserved from '@doeixd/metakit/lowered/observed'
import * as Machine from '@doeixd/metakit/machine'
import * as Node from '@doeixd/metakit/node'
import * as Relation from '@doeixd/metakit/relation'
import { evalNode } from '../src/ops/eval.js'
import { readsOfNode } from '../src/ops/reads.js'
import { residualSettled } from '../src/residualJudge.js'
import { commutes } from '../src/transitionCommutes.js'
import { readsAt } from './footprintRoots.js'

const folder = testFolder('.lowered-soundness-fp-')
afterAll(() => rmSync(folder, { recursive: true, force: true }))

let written = 0
const printed = async <F extends (...args: never) => unknown>(
  compiled: F,
): Promise<{ readonly fn: F; readonly source: string }> => {
  const source = Compile.source(compiled)
  const file = join(folder, `fp-step${written++}.mjs`)
  writeFileSync(file, source)
  const mod: { readonly default: F } = await import(pathToFileURL(file).href)
  return { fn: mod.default, source }
}

const findFoldOf = (node: Node.Node): Node.Fold => {
  if (!Node.$is('Rows')(node)) throw new Error('expected Rows node')
  return node.fold
}

// ---------------------------------------------------------------------------
// H1: If key-declaration inheritance + unkeyed patch key rename
// ---------------------------------------------------------------------------
describe('H1: If key-declaration inheritance and unkeyed patch key rename', () => {
  const Row = Schema.Struct({ id: Text.wellFormed, qty: Schema.Int, flag: Schema.Boolean })
  const Rows = Arr.keyed(Row, e => e.id)
  const State = Schema.Struct({
    flag: Schema.Boolean,
    rows: Rows,
    otherRows: Rows,
    plain: Schema.Array(Row),
  })
  const Input = Schema.Struct({ n: Schema.Int, b: Schema.Boolean })
  const $ = Path.forEnv({ state: State })

  it('does not claim disjointness for If(flag, keyed, patch(plain, rename))', () => {
    const renameT = Transition.make({
      state: State,
      input: Input,
      apply: ({ state }) => [Transition.patch(state.plain, 'a', () => ({ id: 'b' }))],
    })
    const innerPatch = Path.nodeOf(renameT.writes[0]!.value)
    const chosen = Node.If({
      cond: Path.nodeOf($.state.flag),
      then: Path.nodeOf($.state.rows),
      otherwise: innerPatch,
    })
    const binder = Node.binder()
    const findFold = findFoldOf(
      Path.nodeOf(
        Arr.find(
          $.state.rows,
          r => Eq.is(r.id, 'b'),
          r => r.qty,
        ),
      ),
    )
    const derived = Expr.fromNode(
      Node.Rows({
        fold: findFold,
        over: Node.RowsOver.List({ list: chosen }),
        where: Option.some(
          Node.Call({
            op: Eq.isOp,
            args: [
              Node.Path({ segments: ['id'], ast: Option.none(), bound: binder }),
              Node.Lit({ value: 'b' }),
            ],
          }),
        ),
        value: Option.some(Node.Path({ segments: ['qty'], ast: Option.none(), bound: binder })),
        set: [],
        binder,
      }),
    )

    const patchPlainQty = Transition.make({
      state: State,
      input: Input,
      apply: ({ state, input }) => [Transition.patch(state.plain, 'a', () => ({ qty: input.n }))],
    })

    const s0: typeof State.Type = {
      flag: false,
      rows: Keyed.empty(Rows),
      otherRows: Keyed.empty(Rows),
      plain: [{ id: 'a', qty: 1, flag: true }],
    }
    const s1 = Result.getOrThrow(Transition.step(patchPlainQty, s0, { n: 99, b: true })).state
    expect(evalNode(Path.nodeOf(derived), { state: s0 })).toBe(1)
    expect(evalNode(Path.nodeOf(derived), { state: s1 })).toBe(99)
    expect(
      Graph.disjoint(
        Transition.footprint(patchPlainQty).writes,
        Graph.readsOf(derived, { state: State }),
      ),
    ).toBe(false)
  })

  it('covers reads of every row when If mixes a keyed list with an unkeyed list', () => {
    const derived = Arr.find(
      Expr.when($.state.flag, { then: $.state.rows, else: $.state.plain }),
      r => Bool.and(Eq.is(r.id, 'a'), r.flag),
      r => r.qty,
    )
    const patchPlainBFlag = Transition.make({
      state: State,
      input: Input,
      apply: ({ state, input }) => [Transition.patch(state.plain, 'b', () => ({ flag: input.b }))],
    })
    const reads = Graph.readsOf(derived, { state: State })
    // Evaluation on plain = [{ id: 'b', flag: false }, { id: 'a', flag: true }] reads row 'b'.flag.
    expect(Graph.disjoint(Transition.footprint(patchPlainBFlag).writes, reads)).toBe(false)
    expect(reads.may).toEqual(
      Option.some(expect.arrayContaining([['state', 'plain', '*', 'flag']])),
    )
  })

  it('widens an unkeyed patch that renames its pinned key field to a whole-list write', () => {
    const renamePlain = Transition.make({
      state: State,
      input: Input,
      apply: ({ state }) => [Transition.patch(state.plain, 'a', () => ({ id: 'b' }))],
    })
    const fp = Graph.ofState(Transition.footprint(renamePlain))
    expect(fp.writes.must).toContainEqual(['plain'])
  })

  it('keeps key precision when If pairs a keyed list with a null literal or another identically keyed list', () => {
    const patchB = Transition.make({
      state: State,
      input: Input,
      apply: ({ state, input }) => [Transition.patch(state.rows, 'b', () => ({ qty: input.n }))],
    })
    const withNull = Arr.find(
      Expr.when($.state.flag, { then: $.state.rows, else: null }),
      r => Eq.is(r.id, 'a'),
      r => r.qty,
    )
    expect(
      Graph.disjoint(
        Transition.footprint(patchB).writes,
        Graph.readsOf(withNull, { state: State }),
      ),
    ).toBe(true)

    const withSameKey = Arr.find(
      Expr.when($.state.flag, { then: $.state.rows, else: $.state.otherRows }),
      r => Eq.is(r.id, 'a'),
      r => r.qty,
    )
    expect(
      Graph.disjoint(
        Transition.footprint(patchB).writes,
        Graph.readsOf(withSameKey, { state: State }),
      ),
    ).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// H2: ops/reads.ts whole-row reads (Expr.reads, residualSettled, Pairs.commutes)
// ---------------------------------------------------------------------------
describe('H2: ops/reads.ts emits whole-row reads for byKey, find, keep, and patch', () => {
  const Row = Schema.Struct({
    id: Text.wellFormed,
    qty: Schema.Int,
    stock: Schema.Int,
    tag: Schema.String,
  })
  const Rows = Arr.keyed(Row, e => e.id)
  const State = Schema.Struct({
    rows: Rows,
    out: Schema.NullOr(Schema.Int),
    flag: Schema.Boolean,
  })
  const Input = Schema.Struct({ n: Schema.Int })
  const $ = Path.forEnv({ state: State })

  const T1 = Transition.make({
    state: State,
    input: Input,
    apply: ({ state, input }) => [Transition.patch(state.rows, 'a', () => ({ qty: input.n }))],
  })
  const w1 = Transition.footprint(T1).writes

  it('covers whole-row reads in Expr.reads for byKey, keep, and Rec.get(byKey)', () => {
    const byKeyReads = Expr.reads(Arr.byKey($.state.rows, 'a'))
    expect(Graph.writesOverlapReads(w1, readsAt(Graph.Root.Env, byKeyReads))).toBe(true)
    expect(Option.getOrThrow(byKeyReads)).toContainEqual(['state', 'rows', '*'])

    const keepReads = Expr.reads(Arr.keep($.state.rows, r => Ord.gt(r.stock, 0)))
    expect(Graph.writesOverlapReads(w1, readsAt(Graph.Root.Env, keepReads))).toBe(true)
    expect(Option.getOrThrow(keepReads)).toContainEqual(['state', 'rows', '*'])

    const recGetReads = Expr.reads(Rec.get(Arr.byKey($.state.rows, 'a'), r => r.qty))
    expect(Graph.writesOverlapReads(w1, readsAt(Graph.Root.Env, recGetReads))).toBe(true)
  })

  it('preserves field precision when keep feeds an enclosing scalar fold', () => {
    const patchTag = Transition.make({
      state: State,
      input: Schema.Struct({ t: Schema.String }),
      apply: ({ state, input }) => [Transition.patch(state.rows, 'a', () => ({ tag: input.t }))],
    })
    const kept = Arr.keep($.state.rows, r => Ord.gt(r.stock, 0))
    const sumKeep = Arr.sum(kept, r => r.qty)
    const reads = Expr.reads(sumKeep)
    expect(Graph.writesOverlapReads(w1, readsAt(Graph.Root.Env, reads))).toBe(true)
    expect(
      Graph.writesOverlapReads(
        Transition.footprint(patchTag).writes,
        readsAt(Graph.Root.Env, reads),
      ),
    ).toBe(false)
  })

  it('covers whole-row reads in residualSettled and prevents false Verdict.True in Pairs.commutes', () => {
    const settled = residualSettled(
      Path.nodeOf(
        Eq.is(
          Rec.get(Arr.byKey($.state.rows, 'a'), r => r.qty),
          99,
        ),
      ),
      {},
    )
    expect(settled._tag).toBe('Open')
    if (settled._tag === 'Open') {
      expect(Graph.writesOverlapReads(w1, readsAt(Graph.Root.Env, settled.reads))).toBe(true)
    }

    const T2 = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.set(
          state.out,
          Rec.get(Arr.byKey(state.rows, 'a'), r => r.qty),
        ),
      ],
    })
    const T3 = Transition.make({
      state: State,
      input: Schema.Struct({}),
      when: ({ state }) =>
        Ord.gt(
          Rec.get(Arr.byKey(state.rows, 'a'), r => r.qty),
          50,
        ),
      apply: ({ state }) => [Transition.set(state.flag, true)],
    })

    expect(Verdict.isTrue(commutes(T1, T2))).toBe(false)
    expect(Verdict.isTrue(commutes(T1, T3))).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// H3: Nullable / optionalKey / Option ancestor reads on nested writes
// ---------------------------------------------------------------------------
describe('H3: Transition.footprint emits absent-capable ancestor reads on nested writes', () => {
  const Sub = Schema.Struct({ x: Schema.Int, y: Schema.Int })

  it('marks NullOr ancestor as must read so clearing parent is not disjoint from child write', () => {
    const State = Schema.Struct({ sub: Schema.NullOr(Sub) })
    const T1 = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.sub, null)],
    })
    const T2 = Transition.make({
      state: State,
      input: Schema.Struct({ n: Schema.Int }),
      apply: ({ state, input }) => [Transition.set(state.sub.x, input.n)],
    })

    const fp2 = Transition.footprint(T2)
    expect(Graph.ofState(fp2).reads.must).toContainEqual(['sub'])
    expect(Graph.disjoint(Transition.footprint(T1).writes, fp2.reads)).toBe(false)
  })

  it('marks optionalKey ancestor as must read', () => {
    const State = Schema.Struct({ sub: Schema.optionalKey(Sub) })
    const T1 = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.sub, { x: 0, y: 0 })],
    })
    const T2 = Transition.make({
      state: State,
      input: Schema.Struct({ n: Schema.Int }),
      apply: ({ state, input }) => [Transition.set(state.sub.x, input.n)],
    })

    const fp2 = Transition.footprint(T2)
    expect(Graph.ofState(fp2).reads.must).toContainEqual(['sub'])
    expect(Graph.disjoint(Transition.footprint(T1).writes, fp2.reads)).toBe(false)
  })

  it('marks Option ancestor and deeply nested nullable ancestor as must read, but skips required struct ancestors', () => {
    const State = Schema.Struct({
      req: Sub,
      opt: Schema.Option(Sub),
      outer: Schema.Struct({ inner: Schema.NullOr(Sub) }),
    })
    const WriteReqX = Transition.make({
      state: State,
      input: Schema.Struct({ n: Schema.Int }),
      apply: ({ state, input }) => [Transition.set(state.req.x, input.n)],
    })
    const WriteReqY = Transition.make({
      state: State,
      input: Schema.Struct({ n: Schema.Int }),
      apply: ({ state, input }) => [Transition.set(state.req.y, input.n)],
    })
    expect(Graph.ofState(Transition.footprint(WriteReqX)).reads.must).toEqual([])
    expect(
      Graph.disjoint(Transition.footprint(WriteReqY).writes, Transition.footprint(WriteReqX).reads),
    ).toBe(true)

    const WriteOptX = Transition.make({
      state: State,
      input: Schema.Struct({ n: Schema.Int }),
      apply: ({ state, input }) => [Transition.set(state.opt.x, input.n)],
    })
    expect(Graph.ofState(Transition.footprint(WriteOptX)).reads.must).toContainEqual(['opt'])

    const WriteDeepX = Transition.make({
      state: State,
      input: Schema.Struct({ n: Schema.Int }),
      apply: ({ state, input }) => [Transition.set(state.outer.inner.x, input.n)],
    })
    const deepMust = Graph.ofState(Transition.footprint(WriteDeepX)).reads.must
    expect(deepMust).toContainEqual(['outer', 'inner'])
    expect(deepMust).not.toContainEqual(['outer'])
  })
})

// ---------------------------------------------------------------------------
// H4: Transition.footprint checked() classifies optionalKey as may and required Unknown as must
// ---------------------------------------------------------------------------
describe('H4: checked() puts optionalKey in may and required Unknown/Any in must', () => {
  const State = Schema.Struct({ x: Schema.Int })

  it('classifies input optionalKey fields as may and required Unknown fields as must', () => {
    const Input = Schema.Struct({
      req: Schema.Int,
      opt: Schema.optionalKey(Schema.Int),
      anyField: Schema.Unknown,
      optAny: Schema.optionalKey(Schema.Unknown),
    })
    const T = Transition.make({
      state: State,
      input: Input,
      apply: ({ state, input }) => [Transition.set(state.x, input.req)],
    })
    const { reads } = Transition.footprint(T)
    expect(reads.must).toContainEqual(['input', 'req'])
    expect(reads.must).toContainEqual(['input', 'anyField'])
    expect(reads.must).not.toContainEqual(['input', 'opt'])
    expect(reads.must).not.toContainEqual(['input', 'optAny'])
    expect(Option.getOrThrow(reads.may)).toContainEqual(['input', 'opt'])
    expect(Option.getOrThrow(reads.may)).toContainEqual(['input', 'optAny'])
    expect(Graph.exact(reads)).toBe(false)

    // Required Unknown field is genuinely required for admission.
    // @ts-expect-error: missing required Unknown field `anyField`
    expect(Result.isFailure(Transition.step(T, { x: 0 }, { req: 5 }))).toBe(true)
    const stepped = Result.getOrThrow(Transition.step(T, { x: 0 }, { req: 5, anyField: 1 }))
    expect(stepped.state).toEqual({ x: 5 })
  })

  it('classifies supplied optionalKey and Unknown fields identically', () => {
    const T = Transition.make({
      state: State,
      input: Schema.Struct({}),
      supplied: {
        req: Schema.Int,
        opt: Schema.optionalKey(Schema.Int),
        anySup: Schema.Unknown,
      },
      apply: ({ state, supplied }) => [Transition.set(state.x, supplied.req)],
    })
    const { reads } = Transition.footprint(T)
    expect(reads.must).toContainEqual(['supplied', 'req'])
    expect(reads.must).toContainEqual(['supplied', 'anySup'])
    expect(reads.must).not.toContainEqual(['supplied', 'opt'])
    expect(Option.getOrThrow(reads.may)).toContainEqual(['supplied', 'opt'])
  })
})

// ---------------------------------------------------------------------------
// H5: observeStructured skips target matching for arr.with and Rows(patch)
// ---------------------------------------------------------------------------
describe('H5: stepObserved and applyObserved agree when arr.with or Rows(patch) reads another list', () => {
  const Row = Schema.Struct({ org: Text.wellFormed, seq: Schema.Int, qty: Schema.Int })
  const Rows = Arr.keyed(
    Row,
    Key.by(e => [e.org, e.seq] as const),
  )
  const State = Schema.Struct({ a: Rows, b: Rows, rep: Row })

  const s0: typeof State.Type = {
    a: Keyed.make(Rows, [
      { org: 'a', seq: 0, qty: 1 },
      { org: 'a', seq: 1, qty: 2 },
    ]),
    b: Keyed.make(Rows, [
      { org: 'b', seq: 0, qty: 10 },
      { org: 'b', seq: 1, qty: 20 },
    ]),
    rep: { org: 'r', seq: 9, qty: 99 },
  }

  it('falls back to path write when state.a is assigned Arr.with(state.b, 0, state.rep)', () => {
    const T = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.a, Arr.with(state.b, 0, state.rep))],
    })
    const stepped = Result.getOrThrow(Transition.step(T, s0, {}))
    const observed = Result.getOrThrow(Machine.stepObserved(T, s0, {}))
    const replayed = Machine.applyObserved(s0, observed.writes)
    expect(observed.writes).toEqual([{ kind: 'path', path: ['a'], value: stepped.state.a }])
    expect(replayed.a.toArray()).toEqual(stepped.state.a.toArray())
    expect(Equal.equals(replayed, stepped.state)).toBe(true)
  })

  it('falls back to path write when state.a is assigned a Rows(patch) over state.b', () => {
    const sharedB: typeof State.Type = {
      ...s0,
      b: Keyed.make(Rows, [
        { org: 'a', seq: 0, qty: 10 },
        { org: 'b', seq: 1, qty: 20 },
      ]),
    }
    const patchB = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.patch(state.b, ['a', 0] as const, () => ({ qty: 77 }))],
    })
    const T = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: () => [
        {
          _tag: 'WriteEquation' as const,
          target: ['a'],
          value: patchB.writes[0]!.value,
        },
      ],
    })
    const stepped = Result.getOrThrow(Transition.step(T, sharedB, {}))
    const observed = Result.getOrThrow(Machine.stepObserved(T, sharedB, {}))
    const replayed = Machine.applyObserved(sharedB, observed.writes)
    expect(observed.writes).toEqual([{ kind: 'path', path: ['a'], value: stepped.state.a }])
    expect(replayed.a.toArray()).toEqual(stepped.state.a.toArray())
    expect(Equal.equals(replayed, stepped.state)).toBe(true)
  })

  it('keeps granular structured keyed writes for in-place patch and setAt on state.a', () => {
    const PatchA = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.patch(state.a, ['a', 0] as const, () => ({ qty: 42 }))],
    })
    const obsPatch = Result.getOrThrow(Machine.stepObserved(PatchA, s0, {}))
    expect(obsPatch.writes.map(w => w.kind)).toEqual(['keyed-field'])
    expect(Equal.equals(Machine.applyObserved(s0, obsPatch.writes), obsPatch.state)).toBe(true)

    const SetAtA = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.a, Arr.with(state.a, 0, state.rep))],
    })
    const obsWith = Result.getOrThrow(Machine.stepObserved(SetAtA, s0, {}))
    expect(obsWith.writes.map(w => w.kind)).toEqual(['keyed-remove', 'keyed-insert'])
    expect(Equal.equals(Machine.applyObserved(s0, obsWith.writes), obsWith.state)).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// H6: Sets.of field inside a keyed row (rebuilt by ops/folds.ts:writeFields)
// ---------------------------------------------------------------------------
describe('H6: Transition.patch on Sets.of field inside a keyed list', () => {
  const Row = Schema.Struct({ id: Text.wellFormed, tags: Sets.of(Schema.Int) })
  const Rows = Arr.keyed(Row, e => e.id)
  const State = Schema.Struct({ rows: Rows })
  const T = Transition.make({
    state: State,
    input: Schema.Struct({ v: Schema.Int }),
    apply: ({ state, input }) => [
      Transition.patch(state.rows, 'a', r => ({ tags: Sets.include(r.tags, input.v) })),
    ],
  })

  it('preserves Set in Transition.step and agrees with applyObserved', () => {
    const s0: typeof State.Type = { rows: Keyed.make(Rows, [{ id: 'a', tags: new Set([1]) }]) }
    const stepped = Result.getOrThrow(Transition.step(T, s0, { v: 2 }))
    const observed = Result.getOrThrow(Machine.stepObserved(T, s0, { v: 2 }))
    const replayed = Machine.applyObserved(s0, observed.writes)
    expect(stepped.state.rows.toArray()[0]!.tags instanceof Set).toBe(true)
    expect(Schema.is(State)(stepped.state)).toBe(true)
    expect(Equal.equals(stepped.state, replayed)).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// H7: Compile.source lowered JS normalizes Lit(-0) to 0
// ---------------------------------------------------------------------------
describe('H7: Compile.source lowered JS agrees on Lit(-0)', () => {
  it('normalizes -0 literal to 0 so writes and state agree with Transition.step and Compile', async () => {
    const State = Schema.Struct({ x: Schema.Number })
    const T = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.x, -0)],
    })
    const compiled = Compile.transition(T)
    const { fn: lowered } = await printed(compiled)

    const s0: typeof State.Type = { x: 0 }
    const interpreted = Result.getOrThrow(Transition.step(T, s0, {}))
    const inProcess = compiled(s0, {})
    const fromSource = lowered(s0, {})

    expect(Object.is(interpreted.state.x, -0)).toBe(false)
    expect(inProcess.ok).toBe(true)
    expect(fromSource.ok).toBe(true)
    if (inProcess.ok && fromSource.ok) {
      expect(inProcess.writes).toEqual([])
      expect(fromSource.writes).toEqual([])
      expect(Object.is(fromSource.state.x, -0)).toBe(false)
      expect(Object.is(fromSource.state.x, 0)).toBe(true)
    }
  })
})

it('a held term allows lookup by a distinct key', () => {
  const rows = emittedRows(1)
  const held = Lowered.holdFieldKeyed(
    rows,
    { _tag: 'Keyed', field: 'id' },
    undefined,
    undefined,
    undefined,
    'term',
  )
  if (!Lowered.isTable(held)) throw Error('expected an indexed term')
  expect(Kept.tableGet(held, 'a')).toEqual(Option.some(rows[1]))
})

// ---------------------------------------------------------------------------
// Widened seeded footprint soundness search covering H1-H7 shapes
// ---------------------------------------------------------------------------
describe('widened seeded footprint soundness search (H1-H7 shapes)', () => {
  const Line = Schema.Struct({
    id: Text.wellFormed,
    qty: Schema.Int,
    price: Schema.Int,
    flag: Schema.Boolean,
  })
  const Lines = Arr.keyed(Line, e => e.id)

  const GridRow = Schema.Struct({
    org: Text.wellFormed,
    seq: Schema.Int,
    qty: Schema.Int,
  })
  const Grid = Arr.keyed(
    GridRow,
    Key.by(e => [e.org, e.seq] as const),
  )

  const TaggedRow = Schema.Struct({
    id: Text.wellFormed,
    tags: Sets.of(Schema.Int),
    qty: Schema.Int,
  })
  const TaggedRows = Arr.keyed(TaggedRow, e => e.id)

  const Sub = Schema.Struct({ x: Schema.Int, y: Schema.Int })
  const PlacedSub = Schema.Struct({ x: Schema.Int })
  const PlacedRow = Schema.Struct({
    id: Text.wellFormed,
    sub: Schema.NullOr(PlacedSub),
    other: Schema.Int,
  })
  const PlacedRows = Arr.keyed(PlacedRow, r => r.id)
  const OrderLine = Schema.Struct({ qty: Schema.Int })
  const OrderLines = Relation.make('lines', OrderLine, { cardinality: 'many' })
  const Order = Schema.Struct({ id: Text.wellFormed })

  const State = Schema.Struct({
    lines: Lines,
    plain: Schema.Array(Line),
    grid: Grid,
    gridB: Grid,
    repGrid: GridRow,
    tagged: TaggedRows,
    placedRows: PlacedRows,
    orders: Schema.Tuple([Order, Order]),
    subNull: Schema.NullOr(Sub),
    subOpt: Schema.optionalKey(Sub),
    useKeyed: Schema.Boolean,
    negZero: Schema.Number,
    other: Schema.Int,
  })
  type StateValue = typeof State.Type
  const $ = Path.forEnv({ state: State })

  const plainState = (s: StateValue) => ({
    ...s,
    lines: s.lines.toArray(),
    grid: s.grid.toArray(),
    gridB: s.gridB.toArray(),
    tagged: s.tagged.toArray().map(r => ({ ...r, tags: [...r.tags] })),
    placedRows: s.placedRows.toArray(),
  })

  it('holds Graph.disjoint, Expr.reads, stepObserved/applyObserved, ancestor reads, and lowered -0 across 10,000+ cases', async () => {
    let seed = 0x20261206
    const nextInt = (max: number): number => {
      seed = (seed + 0x6d2b79f5) | 0
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return ((t ^ (t >>> 14)) >>> 0) % max
    }

    const makeOrder = (id: string, qty: number): typeof Order.Type =>
      Relation.withRows({ id }, OrderLines, [{ qty }])

    /** `run`'s answer, asked for at its first use and kept. */
    const once = <A>(run: () => A): (() => A) => {
      let made: Option.Option<A> = Option.none()
      return () =>
        Option.getOrElse(made, () => {
          const answer = run()
          made = Option.some(answer)
          return answer
        })
    }

    const keys = ['a', 'b', 'c'] as const
    const makeState = (): StateValue => {
      const base: StateValue = {
        lines: Keyed.make(
          Lines,
          keys.map(id => ({
            id,
            qty: nextInt(5),
            price: 1 + nextInt(40),
            flag: nextInt(2) === 0,
          })),
        ),
        plain: keys.map(id => ({
          id,
          qty: nextInt(5),
          price: 1 + nextInt(40),
          flag: nextInt(2) === 0,
        })),
        grid: Keyed.make(Grid, [
          { org: 'a', seq: 0, qty: nextInt(20) },
          { org: 'a', seq: 1, qty: nextInt(20) },
        ]),
        gridB: Keyed.make(Grid, [
          { org: 'a', seq: 0, qty: 20 + nextInt(20) },
          { org: 'b', seq: 1, qty: 20 + nextInt(20) },
        ]),
        repGrid: { org: 'r', seq: 9, qty: nextInt(50) },
        tagged: Keyed.make(TaggedRows, [
          { id: 'a', tags: new Set(nextInt(2) === 0 ? [1] : [1, 2]), qty: nextInt(10) },
          { id: 'b', tags: new Set(nextInt(2) === 0 ? [2] : [3]), qty: nextInt(10) },
        ]),
        placedRows: Keyed.make(PlacedRows, [
          { id: 'a', sub: nextInt(3) === 0 ? null : { x: nextInt(10) }, other: nextInt(10) },
          { id: 'b', sub: { x: nextInt(10) }, other: nextInt(10) },
        ]),
        orders: [makeOrder('o1', 1 + nextInt(20)), makeOrder('o2', 20 + nextInt(20))],
        subNull: nextInt(3) === 0 ? null : { x: nextInt(10), y: nextInt(10) },
        useKeyed: nextInt(2) === 0,
        negZero: [0, -0, 1, 2][nextInt(4)]!,
        other: nextInt(10),
      }
      return nextInt(3) === 0 ? base : { ...base, subOpt: { x: nextInt(10), y: nextInt(10) } }
    }

    const PatchLinesAPrice = Transition.make({
      state: State,
      input: Schema.Struct({ v: Schema.Int }),
      apply: ({ state, input }) => [Transition.patch(state.lines, 'a', () => ({ price: input.v }))],
    })
    const PatchLinesBFlag = Transition.make({
      state: State,
      input: Schema.Struct({ b: Schema.Boolean }),
      apply: ({ state, input }) => [Transition.patch(state.lines, 'b', () => ({ flag: input.b }))],
    })
    const PatchLinesARename = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.patch(state.lines, 'a', () => ({ id: 'renamed' }))],
    })
    const PatchPlainAQty = Transition.make({
      state: State,
      input: Schema.Struct({ v: Schema.Int }),
      apply: ({ state, input }) => [Transition.patch(state.plain, 'a', () => ({ qty: input.v }))],
    })
    const PatchPlainBFlag = Transition.make({
      state: State,
      input: Schema.Struct({ b: Schema.Boolean }),
      apply: ({ state, input }) => [Transition.patch(state.plain, 'b', () => ({ flag: input.b }))],
    })
    const PatchPlainARename = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.patch(state.plain, 'a', () => ({ id: 'b' }))],
    })
    const ToggleUseKeyed = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.useKeyed, Bool.not(state.useKeyed))],
    })
    const ClearSubNull = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.subNull, null)],
    })
    const SetSubNullX = Transition.make({
      state: State,
      input: Schema.Struct({ v: Schema.Int }),
      apply: ({ state, input }) => [Transition.set(state.subNull.x, input.v)],
    })
    const SetSubOptWhole = Transition.make({
      state: State,
      input: Schema.Struct({ v: Schema.Int }),
      apply: ({ state, input }) => [
        Transition.set(state.subOpt, Rec.make(Sub, { x: input.v, y: 0 })),
      ],
    })
    const SetSubOptX = Transition.make({
      state: State,
      input: Schema.Struct({ v: Schema.Int }),
      apply: ({ state, input }) => [Transition.set(state.subOpt.x, input.v)],
    })
    const PatchGridA0 = Transition.make({
      state: State,
      input: Schema.Struct({ v: Schema.Int }),
      apply: ({ state, input }) => [
        Transition.patch(state.grid, ['a', 0] as const, () => ({ qty: input.v })),
      ],
    })
    const SetGridWithB = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.grid, Arr.with(state.gridB, 0, state.repGrid))],
    })
    const patchGridB = Transition.make({
      state: State,
      input: Schema.Struct({ v: Schema.Int }),
      apply: ({ state, input }) => [
        Transition.patch(state.gridB, ['a', 0] as const, () => ({ qty: input.v })),
      ],
    })
    const SetGridPatchB = Transition.make({
      state: State,
      input: Schema.Struct({ v: Schema.Int }),
      apply: () => [
        { _tag: 'WriteEquation' as const, target: ['grid'], value: patchGridB.writes[0]!.value },
      ],
    })
    const SetGridWithSelf = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.grid, Arr.with(state.grid, 0, state.repGrid))],
    })
    const PatchTaggedAQty = Transition.make({
      state: State,
      input: Schema.Struct({ v: Schema.Int }),
      apply: ({ state, input }) => [Transition.patch(state.tagged, 'a', () => ({ qty: input.v }))],
    })
    const PatchTaggedATags = Transition.make({
      state: State,
      input: Schema.Struct({ v: Schema.Int }),
      apply: ({ state, input }) => [
        Transition.patch(state.tagged, 'a', r => ({ tags: Sets.include(r.tags, input.v) })),
      ],
    })
    const PatchLinesBRename = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.patch(state.lines, 'b', () => ({ id: 'b2' }))],
    })
    const PatchGridRename = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.patch(state.grid, ['a', 1] as const, () => ({ seq: 2 }))],
    })
    const PatchWhereRenameTagged = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.patchWhere(
          state.tagged,
          r => Eq.is(r.id, 'a'),
          () => ({ id: 'a2' }),
        ),
      ],
    })
    const AppendTagged = Transition.make({
      state: State,
      input: Schema.Struct({ v: Schema.Int }),
      apply: ({ state, input }) => [
        Transition.append(state.tagged, {
          id: 'z',
          tags: Sets.include([1], input.v),
          qty: input.v,
        }),
      ],
    })
    const InsertTagged = Transition.make({
      state: State,
      input: Schema.Struct({ v: Schema.Int }),
      apply: ({ state, input }) => [
        Transition.insert(state.tagged, {
          id: 'z',
          tags: Sets.include([2], input.v),
          qty: input.v,
        }),
      ],
    })
    const SetAtTagged = Transition.make({
      state: State,
      input: Schema.Struct({ v: Schema.Int }),
      apply: ({ state, input }) => [
        Transition.setAt(
          state.tagged,
          0,
          Rec.make(TaggedRow, { id: 'a3', tags: Sets.include([3], input.v), qty: input.v }),
        ),
      ],
    })
    const SetNegZero = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.negZero, -0)],
    })
    const SetOther = Transition.make({
      state: State,
      input: Schema.Struct({ v: Schema.Int }),
      apply: ({ state, input }) => [Transition.set(state.other, input.v)],
    })
    const PlacedChild = Machine.make({
      state: PlacedRow,
      transitions: {
        SetSubX: Transition.make({
          state: PlacedRow,
          input: Schema.Struct({ v: Schema.Int }),
          apply: ({ state, input }) => [Transition.set(state.sub.x, input.v)],
        }),
        ClearSub: Transition.make({
          state: PlacedRow,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.sub, null)],
        }),
        SetRowOther: Transition.make({
          state: PlacedRow,
          input: Schema.Struct({ v: Schema.Int }),
          apply: ({ state, input }) => [Transition.set(state.other, input.v)],
        }),
      },
    })
    const PlacedParent = Machine.make({
      state: State,
      transitions: { ...Machine.each(Path.from(State).placedRows, PlacedChild).transitions },
    })
    const PlacedSetSubX = PlacedParent.transitions.SetSubX
    const LiftedPlacedSetSubX = Transition.lift(
      Path.make<StateValue, StateValue>([]),
      PlacedSetSubX,
      { state: State },
    )
    const PlacedClearSub = PlacedParent.transitions.ClearSub
    const PlacedSetOther = PlacedParent.transitions.SetRowOther
    const SetOrder0 = Transition.make({
      state: State,
      input: Schema.Struct({ order: Order }),
      apply: ({ state, input }) => [Transition.set(state.orders[0], input.order)],
    })
    const MoveGrid = Transition.make({
      state: State,
      input: Schema.Struct({
        key: Schema.Tuple([Schema.String, Schema.Number]),
        to: Schema.Number,
      }),
      apply: ({ state, input }) => [Transition.move(state.grid, input.key, input.to)],
    })
    const RecBox = Schema.Struct({ items: RecItems, tag: Text.wellFormed })
    const RecState = Schema.Struct({ x: Schema.Int })
    const EmitRecBox = Transition.make({
      state: RecState,
      input: Schema.Struct({
        rows: Schema.Array(RecItem),
        n: Schema.Int,
      }),
      apply: ({ state, input }) => [Transition.set(state.x, input.n)],
      emits: ({ input }) => [
        Transition.emit('RecBoxBuilt', {
          box: Rec.make(RecBox, { items: input.rows, tag: 'ok' }),
        }),
      ],
    })

    const compiledNegZero = Compile.transition(SetNegZero)
    const { fn: loweredNegZero } = await printed(compiledNegZero)
    const compiledMoveGrid = Compile.transition(MoveGrid)
    const { fn: loweredMoveGrid } = await printed(compiledMoveGrid)
    const compiledEmitRecBox = Compile.transition(EmitRecBox)
    const { fn: loweredEmitRecBox } = await printed(compiledEmitRecBox)

    const transitions: ReadonlyArray<{
      readonly name: string
      readonly checkObserved: boolean
      readonly run: (state: StateValue) => {
        readonly writes: Graph.Writes
        readonly stepped: Result.Result<
          Transition.StepResult<StateValue, never>,
          Transition.Refused
        >
        readonly observed: Result.Result<
          Transition.StepResult<StateValue, never> & {
            readonly writes: ReadonlyArray<Machine.ObservedWrite>
          },
          Transition.Refused
        >
      }
    }> = [
      {
        name: 'PatchLinesAPrice',
        checkObserved: true,
        run: s => {
          const input = { v: 50 + nextInt(50) }
          return {
            writes: Transition.footprint(PatchLinesAPrice).writes,
            stepped: Transition.step(PatchLinesAPrice, s, input),
            observed: Machine.stepObserved(PatchLinesAPrice, s, input),
          }
        },
      },
      {
        name: 'PatchLinesBFlag',
        checkObserved: true,
        run: s => {
          const input = { b: nextInt(2) === 0 }
          return {
            writes: Transition.footprint(PatchLinesBFlag).writes,
            stepped: Transition.step(PatchLinesBFlag, s, input),
            observed: Machine.stepObserved(PatchLinesBFlag, s, input),
          }
        },
      },
      {
        name: 'PatchLinesARename',
        checkObserved: true,
        run: s => ({
          writes: Transition.footprint(PatchLinesARename).writes,
          stepped: Transition.step(PatchLinesARename, s, {}),
          observed: Machine.stepObserved(PatchLinesARename, s, {}),
        }),
      },
      {
        name: 'PatchPlainAQty',
        checkObserved: true,
        run: s => {
          const input = { v: 50 + nextInt(50) }
          return {
            writes: Transition.footprint(PatchPlainAQty).writes,
            stepped: Transition.step(PatchPlainAQty, s, input),
            observed: Machine.stepObserved(PatchPlainAQty, s, input),
          }
        },
      },
      {
        name: 'PatchPlainBFlag',
        checkObserved: true,
        run: s => {
          const input = { b: nextInt(2) === 0 }
          return {
            writes: Transition.footprint(PatchPlainBFlag).writes,
            stepped: Transition.step(PatchPlainBFlag, s, input),
            observed: Machine.stepObserved(PatchPlainBFlag, s, input),
          }
        },
      },
      {
        name: 'PatchPlainARename',
        checkObserved: true,
        run: s => ({
          writes: Transition.footprint(PatchPlainARename).writes,
          stepped: Transition.step(PatchPlainARename, s, {}),
          observed: Machine.stepObserved(PatchPlainARename, s, {}),
        }),
      },
      {
        name: 'ToggleUseKeyed',
        checkObserved: true,
        run: s => ({
          writes: Transition.footprint(ToggleUseKeyed).writes,
          stepped: Transition.step(ToggleUseKeyed, s, {}),
          observed: Machine.stepObserved(ToggleUseKeyed, s, {}),
        }),
      },
      {
        name: 'ClearSubNull',
        checkObserved: true,
        run: s => ({
          writes: Transition.footprint(ClearSubNull).writes,
          stepped: Transition.step(ClearSubNull, s, {}),
          observed: Machine.stepObserved(ClearSubNull, s, {}),
        }),
      },
      {
        name: 'SetSubNullX',
        checkObserved: true,
        run: s => {
          const input = { v: 10 + nextInt(20) }
          return {
            writes: Transition.footprint(SetSubNullX).writes,
            stepped: Transition.step(SetSubNullX, s, input),
            observed: Machine.stepObserved(SetSubNullX, s, input),
          }
        },
      },
      {
        name: 'SetSubOptWhole',
        checkObserved: true,
        run: s => {
          const input = { v: 10 + nextInt(20) }
          return {
            writes: Transition.footprint(SetSubOptWhole).writes,
            stepped: Transition.step(SetSubOptWhole, s, input),
            observed: Machine.stepObserved(SetSubOptWhole, s, input),
          }
        },
      },
      {
        name: 'SetSubOptX',
        checkObserved: true,
        run: s => {
          const input = { v: 10 + nextInt(20) }
          return {
            writes: Transition.footprint(SetSubOptX).writes,
            stepped: Transition.step(SetSubOptX, s, input),
            observed: Machine.stepObserved(SetSubOptX, s, input),
          }
        },
      },
      {
        name: 'PatchGridA0',
        checkObserved: true,
        run: s => {
          const input = { v: 50 + nextInt(50) }
          return {
            writes: Transition.footprint(PatchGridA0).writes,
            stepped: Transition.step(PatchGridA0, s, input),
            observed: Machine.stepObserved(PatchGridA0, s, input),
          }
        },
      },
      {
        name: 'SetGridWithB',
        checkObserved: true,
        run: s => ({
          writes: Transition.footprint(SetGridWithB).writes,
          stepped: Transition.step(SetGridWithB, s, {}),
          observed: Machine.stepObserved(SetGridWithB, s, {}),
        }),
      },
      {
        name: 'SetGridPatchB',
        checkObserved: true,
        run: s => {
          const input = { v: 50 + nextInt(50) }
          return {
            writes: Transition.footprint(SetGridPatchB).writes,
            stepped: Transition.step(SetGridPatchB, s, input),
            observed: Machine.stepObserved(SetGridPatchB, s, input),
          }
        },
      },
      {
        name: 'SetGridWithSelf',
        checkObserved: true,
        run: s => ({
          writes: Transition.footprint(SetGridWithSelf).writes,
          stepped: Transition.step(SetGridWithSelf, s, {}),
          observed: Machine.stepObserved(SetGridWithSelf, s, {}),
        }),
      },
      {
        name: 'PatchTaggedAQty',
        checkObserved: true,
        run: s => {
          const input = { v: 20 + nextInt(20) }
          return {
            writes: Transition.footprint(PatchTaggedAQty).writes,
            stepped: Transition.step(PatchTaggedAQty, s, input),
            observed: Machine.stepObserved(PatchTaggedAQty, s, input),
          }
        },
      },
      {
        name: 'PatchTaggedATags',
        checkObserved: true,
        run: s => {
          const input = { v: 1 + nextInt(4) }
          return {
            writes: Transition.footprint(PatchTaggedATags).writes,
            stepped: Transition.step(PatchTaggedATags, s, input),
            observed: Machine.stepObserved(PatchTaggedATags, s, input),
          }
        },
      },
      {
        name: 'PatchWhereRenameTagged',
        checkObserved: true,
        run: s => ({
          writes: Transition.footprint(PatchWhereRenameTagged).writes,
          stepped: Transition.step(PatchWhereRenameTagged, s, {}),
          observed: Machine.stepObserved(PatchWhereRenameTagged, s, {}),
        }),
      },
      {
        name: 'AppendTagged',
        checkObserved: true,
        run: s => {
          const input = { v: 10 + nextInt(10) }
          return {
            writes: Transition.footprint(AppendTagged).writes,
            stepped: Transition.step(AppendTagged, s, input),
            observed: Machine.stepObserved(AppendTagged, s, input),
          }
        },
      },
      {
        name: 'InsertTagged',
        checkObserved: true,
        run: s => {
          const input = { v: 10 + nextInt(10) }
          return {
            writes: Transition.footprint(InsertTagged).writes,
            stepped: Transition.step(InsertTagged, s, input),
            observed: Machine.stepObserved(InsertTagged, s, input),
          }
        },
      },
      {
        name: 'SetAtTagged',
        checkObserved: true,
        run: s => {
          const input = { v: 10 + nextInt(10) }
          return {
            writes: Transition.footprint(SetAtTagged).writes,
            stepped: Transition.step(SetAtTagged, s, input),
            observed: Machine.stepObserved(SetAtTagged, s, input),
          }
        },
      },
      {
        name: 'SetNegZero',
        checkObserved: true,
        run: s => ({
          writes: Transition.footprint(SetNegZero).writes,
          stepped: Transition.step(SetNegZero, s, {}),
          observed: Machine.stepObserved(SetNegZero, s, {}),
        }),
      },
      {
        name: 'SetOther',
        checkObserved: true,
        run: s => {
          const input = { v: nextInt(99) }
          return {
            writes: Transition.footprint(SetOther).writes,
            stepped: Transition.step(SetOther, s, input),
            observed: Machine.stepObserved(SetOther, s, input),
          }
        },
      },
      {
        name: 'PlacedSetSubX',
        checkObserved: true,
        run: s => {
          const input = { id: 'a', v: 10 + nextInt(20) }
          return {
            writes: Transition.footprint(PlacedSetSubX).writes,
            stepped: Transition.step(PlacedSetSubX, s, input),
            observed: Machine.stepObserved(PlacedSetSubX, s, input),
          }
        },
      },
      {
        name: 'PlacedClearSub',
        checkObserved: true,
        run: s => ({
          writes: Transition.footprint(PlacedClearSub).writes,
          stepped: Transition.step(PlacedClearSub, s, { id: 'a' }),
          observed: Machine.stepObserved(PlacedClearSub, s, { id: 'a' }),
        }),
      },
      {
        name: 'PlacedSetOther',
        checkObserved: true,
        run: s => {
          const input = { id: 'a', v: 10 + nextInt(20) }
          return {
            writes: Transition.footprint(PlacedSetOther).writes,
            stepped: Transition.step(PlacedSetOther, s, input),
            observed: Machine.stepObserved(PlacedSetOther, s, input),
          }
        },
      },
      {
        name: 'SetOrder0',
        checkObserved: true,
        run: s => {
          const input = { order: makeOrder('oX', 50 + nextInt(50)) }
          return {
            writes: Transition.footprint(SetOrder0).writes,
            stepped: Transition.step(SetOrder0, s, input),
            observed: Machine.stepObserved(SetOrder0, s, input),
          }
        },
      },
      {
        name: 'MoveGrid',
        checkObserved: true,
        run: s => {
          const input: { readonly key: readonly [string, number]; readonly to: number } = {
            key: ['a', 0],
            to: nextInt(2),
          }
          return {
            writes: Transition.footprint(MoveGrid).writes,
            stepped: Transition.step(MoveGrid, s, input),
            observed: Machine.stepObserved(MoveGrid, s, input),
          }
        },
      },
      {
        name: 'PatchLinesBRename',
        checkObserved: true,
        run: s => ({
          writes: Transition.footprint(PatchLinesBRename).writes,
          stepped: Transition.step(PatchLinesBRename, s, {}),
          observed: Machine.stepObserved(PatchLinesBRename, s, {}),
        }),
      },
      {
        name: 'PatchGridRename',
        checkObserved: true,
        run: s => ({
          writes: Transition.footprint(PatchGridRename).writes,
          stepped: Transition.step(PatchGridRename, s, {}),
          observed: Machine.stepObserved(PatchGridRename, s, {}),
        }),
      },
    ]

    const renamePlainNode = Path.nodeOf(PatchPlainARename.writes[0]!.value)
    const mixedRenameList = Node.If({
      cond: Path.nodeOf($.state.useKeyed),
      then: Path.nodeOf($.state.lines),
      otherwise: renamePlainNode,
    })
    const mixedBinder = Node.binder()
    const findFold = findFoldOf(
      Path.nodeOf(
        Arr.find(
          $.state.lines,
          r => Eq.is(r.id, 'b'),
          r => r.qty,
        ),
      ),
    )
    const mixedRenameFindNode = Node.Rows({
      fold: findFold,
      over: Node.RowsOver.List({ list: mixedRenameList }),
      where: Option.some(
        Node.Call({
          op: Eq.isOp,
          args: [
            Node.Path({ segments: ['id'], ast: Option.none(), bound: mixedBinder }),
            Node.Lit({ value: 'b' }),
          ],
        }),
      ),
      value: Option.some(Node.Path({ segments: ['qty'], ast: Option.none(), bound: mixedBinder })),
      set: [],
      binder: mixedBinder,
    })

    const keptLines = Arr.keep($.state.lines, e => Ord.gt(e.qty, 0))
    const withDupLine = Arr.with($.state.lines, 0, { id: 'b', qty: 1, price: 5, flag: true })
    const withDupGrid = Arr.with($.state.grid, 0, { org: 'a', seq: 1, qty: 5 })
    const exprTerms: ReadonlyArray<{
      readonly name: string
      readonly expr: Expr.Expr<{ readonly state: StateValue }, unknown>
    }> = [
      { name: 'byKey(lines, a)', expr: Arr.byKey($.state.lines, 'a') },
      { name: 'byKey(lines, b)', expr: Arr.byKey($.state.lines, 'b') },
      {
        name: 'Rec.get(byKey(lines, a), price)',
        expr: Rec.get(Arr.byKey($.state.lines, 'a'), r => r.price),
      },
      { name: 'keep(lines, qty>0)', expr: keptLines },
      { name: 'sum(keep(lines, qty>0), price)', expr: Arr.sum(keptLines, e => e.price) },
      {
        name: 'find(If(useKeyed, lines, plain), id=a && flag).price',
        expr: Arr.find(
          Expr.when($.state.useKeyed, { then: $.state.lines, else: $.state.plain }),
          r => Bool.and(Eq.is(r.id, 'a'), r.flag),
          r => r.price,
        ),
      },
      {
        name: 'find(If(useKeyed, lines, null), id=b).price',
        expr: Arr.find(
          Expr.when($.state.useKeyed, { then: $.state.lines, else: null }),
          r => Eq.is(r.id, 'b'),
          r => r.price,
        ),
      },
      {
        name: 'find(plain, id=b).qty',
        expr: Arr.find(
          $.state.plain,
          r => Eq.is(r.id, 'b'),
          r => r.qty,
        ),
      },
      { name: 'subNull.x', expr: $.state.subNull.x },
      { name: 'subNull.y', expr: $.state.subNull.y },
      { name: 'subOpt.x', expr: $.state.subOpt.x },
      { name: 'byKey(grid, a/0)', expr: Arr.byKey($.state.grid, ['a', 0] as const) },
      { name: 'byKey(grid, a/1)', expr: Arr.byKey($.state.grid, ['a', 1] as const) },
      { name: 'byKey(tagged, a)', expr: Arr.byKey($.state.tagged, 'a') },
      {
        name: 'find(tagged, id=a).has(1)',
        expr: Arr.find(
          $.state.tagged,
          r => Eq.is(r.id, 'a'),
          r => Sets.has(r.tags, 1),
        ),
      },
      {
        name: 'find(tagged, id=b).count(tags)',
        expr: Arr.find(
          $.state.tagged,
          r => Eq.is(r.id, 'b'),
          r => Sets.count(r.tags),
        ),
      },
      {
        name: 'find(tagged, id=a).qty',
        expr: Arr.find(
          $.state.tagged,
          r => Eq.is(r.id, 'a'),
          r => r.qty,
        ),
      },
      { name: 'negZero', expr: $.state.negZero },
      { name: 'other', expr: $.state.other },
      {
        name: 'find(placedRows, id=a).sub.x',
        expr: Arr.find(
          $.state.placedRows,
          r => Eq.is(r.id, 'a'),
          r => r.sub.x,
        ),
      },
      {
        name: 'Related.sum(Arr.at(orders, 0), lines.qty)',
        expr: Relation.sum(Arr.at($.state.orders, 0), OrderLines, l => l.qty),
      },
      {
        name: 'Related.sum(If(useKeyed, orders[0], orders[1]), lines.qty)',
        expr: Relation.sum(
          Expr.when($.state.useKeyed, { then: $.state.orders[0], else: $.state.orders[1] }),
          OrderLines,
          l => l.qty,
        ),
      },
      {
        name: 'Related.count(Arr.at(orders, 0), lines)',
        expr: Relation.count(Arr.at($.state.orders, 0), OrderLines),
      },
      {
        name: 'count(Arr.with(lines, 0, dup-b), flag)',
        expr: Arr.count(withDupLine, r => r.flag),
      },
      {
        name: 'sum(Arr.with(lines, 0, dup-b), price)',
        expr: Arr.sum(withDupLine, r => r.price),
      },
      {
        name: 'any(Arr.with(If(useKeyed, lines, plain), 0, dup-b), flag)',
        expr: Arr.any(
          Arr.with(Expr.when($.state.useKeyed, { then: $.state.lines, else: $.state.plain }), 0, {
            id: 'b',
            qty: 1,
            price: 5,
            flag: true,
          }),
          r => r.flag,
        ),
      },
      {
        name: 'count(Arr.with(keep(lines, qty>0), 0, dup-b), flag)',
        expr: Arr.count(
          Arr.with(keptLines, 0, { id: 'b', qty: 1, price: 5, flag: true }),
          r => r.flag,
        ),
      },
      {
        name: 'sum(Arr.with(grid, 0, dup-a1), qty)',
        expr: Arr.sum(withDupGrid, r => r.qty),
      },
      {
        name: 'find(Arr.with(lines, 0, dup-b), flag).qty',
        expr: Arr.find(
          withDupLine,
          r => r.flag,
          r => r.qty,
        ),
      },
    ]
    const derivedTerms: ReadonlyArray<{
      readonly name: string
      readonly node: Node.Node
      readonly evalTerm: (state: StateValue) => unknown
      readonly readsOfTerm: Graph.Reads
      readonly flatReads: Option.Option<ReadonlyArray<ReadonlyArray<string>>>
    }> = [
      ...exprTerms.map(({ name, expr }) => ({
        name,
        node: Path.nodeOf(expr),
        evalTerm: (state: StateValue) => Expr.evalResult(expr, { state }),
        readsOfTerm: Graph.readsOf(expr, { state: State }),
        flatReads: Expr.reads(expr),
      })),
      {
        name: 'find(If(useKeyed, lines, patch(plain, a->b)), id=b).qty',
        node: mixedRenameFindNode,
        evalTerm: (state: StateValue) => evalNode(mixedRenameFindNode, { state }),
        readsOfTerm: Graph.readsOf(Expr.fromNode(mixedRenameFindNode), { state: State }),
        flatReads: Option.none(),
      },
      (() => {
        const placedWrite = Path.nodeOf(PlacedSetSubX.writes[0]!.value)
        const placedBinder = Node.binder()
        const placedFindNode = Node.Rows({
          fold: findFold,
          over: Node.RowsOver.List({ list: placedWrite }),
          where: Option.some(
            Node.Call({
              op: Eq.isOp,
              args: [
                Node.Path({ segments: ['id'], ast: Option.none(), bound: placedBinder }),
                Node.Lit({ value: 'b' }),
              ],
            }),
          ),
          value: Option.some(
            Node.Path({ segments: ['other'], ast: Option.none(), bound: placedBinder }),
          ),
          set: [],
          binder: placedBinder,
        })
        return {
          name: 'find(PlacedSetSubX.write, id=b).other',
          node: placedFindNode,
          evalTerm: (state: StateValue) =>
            evalNode(placedFindNode, { state, input: { id: 'a', v: 7 }, supplied: {} }),
          readsOfTerm: Graph.readsOf(Expr.fromNode(placedFindNode), {
            state: State,
            input: Option.getOrThrow(PlacedSetSubX.inputSchema),
          }),
          flatReads: readsOfNode(placedFindNode),
        }
      })(),
    ]

    const placedSetSubXReads = Transition.footprint(PlacedSetSubX).reads
    const liftedPlacedSetSubXReads = Transition.footprint(LiftedPlacedSetSubX).reads
    const moveProbeInputs: ReadonlyArray<{
      readonly key: readonly [string, number]
      readonly to: number
    }> = [
      { key: ['a', 0], to: 1 },
      { key: ['a', 0], to: 0 },
      { key: ['a', 0], to: 1e20 },
      { key: ['a', 0], to: Number.NaN },
      { key: ['a', 0], to: 1.5 },
      { key: ['a\0', 0], to: 0 },
      { key: ['a', Number.POSITIVE_INFINITY], to: 0 },
    ]

    let pairChecks = 0
    let disjointChecks = 0
    let flatDisjointChecks = 0
    let placedStepDisjointChecks = 0
    let liftedPlacedDisjointChecks = 0
    let observedChecks = 0
    let compiledNegZeroChecks = 0
    let compiledMoveChecks = 0
    let compiledRecKeyedChecks = 0

    for (let trial = 0; trial < 30; trial++) {
      const state = makeState()
      // Compiled Rec.make into keyed field agreement check (unique and duplicate keys)
      const recInput = { rows: emittedRows(trial), n: trial }
      const inProcRec = compiledEmitRecBox({ x: 0 }, recInput)
      const loweredRec = loweredEmitRecBox({ x: 0 }, recInput)
      if (!inProcRec.ok || !loweredRec.ok) throw Error('the emitted record is a term')
      const reference = Result.getOrThrow(Transition.step(EmitRecBox, { x: 0 }, recInput))
      for (const result of [reference, inProcRec, loweredRec]) {
        expectEmittedRows(result.emitted[0]!.box.items, recInput.rows)
      }
      expect(loweredRec.writes).toEqual(inProcRec.writes)
      compiledRecKeyedChecks++

      // Lowered -0 literal agreement check across trials
      const interp0 = Result.getOrThrow(Transition.step(SetNegZero, state, {}))
      const inProc0 = compiledNegZero(state, {})
      const lowered0 = loweredNegZero(state, {})
      expect(inProc0.ok && lowered0.ok).toBe(true)
      if (inProc0.ok && lowered0.ok) {
        expect(lowered0.writes).toEqual(inProc0.writes)
        expect(Object.is(lowered0.state.negZero, interp0.state.negZero)).toBe(true)
      }
      compiledNegZeroChecks++

      // Lowered structured move agreement across populated and empty grids
      const moveInput = moveProbeInputs[trial % moveProbeInputs.length]!
      const moveState = trial % 3 === 0 ? { ...state, grid: Keyed.empty(Grid) } : state
      const stepMove = Transition.step(MoveGrid, moveState, moveInput)
      const inProcMove = compiledMoveGrid(moveState, moveInput)
      const loweredMove = loweredMoveGrid(moveState, moveInput)
      expect(loweredMove.ok).toBe(inProcMove.ok)
      expect(loweredMove.ok).toBe(Result.isSuccess(stepMove))
      if (inProcMove.ok && loweredMove.ok && Result.isSuccess(stepMove)) {
        expect(loweredMove.writes).toEqual(inProcMove.writes)
        expect(loweredMove.state.grid.toArray()).toEqual(stepMove.success.state.grid.toArray())
      } else if (!inProcMove.ok && !loweredMove.ok && Result.isFailure(stepMove)) {
        const reason = (why: Compile.Why) =>
          why._tag === 'Evaluation' ? why.refusal.reason : why._tag
        const stepReason =
          stepMove.failure.why._tag === 'Evaluation'
            ? stepMove.failure.why.refusal.reason
            : stepMove.failure.why._tag
        expect(reason(loweredMove.why)).toBe(reason(inProcMove.why))
        expect(reason(loweredMove.why)).toBe(stepReason)
      }
      compiledMoveChecks++

      // What stands before the step is the same for every transition: worked out once for a state.
      const placedBefore = once(() => Transition.step(PlacedSetSubX, state, { id: 'a', v: 7 }))
      const liftedBefore = once(() =>
        Transition.step(LiftedPlacedSetSubX, state, { id: 'a', v: 7 }),
      )
      const termsBefore = derivedTerms.map(term => once(() => term.evalTerm(state)))
      for (const tx of transitions) {
        const { writes, stepped, observed } = tx.run(state)
        if (Result.isFailure(stepped)) continue
        const next = stepped.success.state

        // Placed-transition disjointness: stepping tx cannot change PlacedSetSubX's outcome.
        if (Graph.disjoint(writes, placedSetSubXReads)) {
          placedStepDisjointChecks++
          const beforePlaced = placedBefore()
          const afterPlaced = Transition.step(PlacedSetSubX, next, { id: 'a', v: 7 })
          expect(
            Result.isSuccess(afterPlaced),
            `placed disjointness miss: ${tx.name} flipped PlacedSetSubX admission`,
          ).toBe(Result.isSuccess(beforePlaced))
          if (Result.isSuccess(beforePlaced) && Result.isSuccess(afterPlaced)) {
            expect(Option.map(afterPlaced.success.state.placedRows.get('a'), r => r.sub)).toEqual(
              Option.map(beforePlaced.success.state.placedRows.get('a'), r => r.sub),
            )
          }
        }

        if (Graph.disjoint(writes, liftedPlacedSetSubXReads)) {
          liftedPlacedDisjointChecks++
          const beforeLifted = liftedBefore()
          const afterLifted = Transition.step(LiftedPlacedSetSubX, next, { id: 'a', v: 7 })
          expect(
            Result.isSuccess(afterLifted),
            `lifted placed disjointness miss: ${tx.name} flipped LiftedPlacedSetSubX admission`,
          ).toBe(Result.isSuccess(beforeLifted))
        }

        if (tx.checkObserved) {
          const obs = Result.getOrThrow(observed)
          const replayed = Machine.applyObserved(state, obs.writes)
          expect(
            plainState(replayed),
            `observed/replay mismatch on ${tx.name} (trial ${trial})`,
          ).toEqual(plainState(next))
          for (const row of replayed.tagged.toArray()) expect(row.tags).toBeInstanceOf(Set)
          if (tx.name.includes('Tagged')) {
            const jsonWrites: ReadonlyArray<Machine.ObservedWrite> = JSON.parse(
              JSON.stringify(obs.writes),
            )
            const repJson = Machine.applyObserved(state, jsonWrites)
            const repLow = LoweredObserved.applyObserved(state, jsonWrites)
            for (const row of repJson.tagged.toArray()) expect(row.tags).toBeInstanceOf(Set)
            for (const row of repLow.tagged.toArray()) expect(row.tags).toBeInstanceOf(Set)
            expect(repJson.tagged.toArray()).toEqual(next.tagged.toArray())
            expect(repLow.tagged.toArray()).toEqual(next.tagged.toArray())
          }
          observedChecks++
        }

        for (const [at, term] of derivedTerms.entries()) {
          pairChecks++
          const before = termsBefore[at]!
          const after = once(() => term.evalTerm(next))
          if (Graph.disjoint(writes, term.readsOfTerm)) {
            disjointChecks++
            expect(after(), `Graph.disjoint miss: ${tx.name} vs ${term.name}`).toStrictEqual(
              before(),
            )
          }
          if (
            Option.isSome(term.flatReads) &&
            !Graph.writesOverlapReads(writes, readsAt(Graph.Root.Env, term.flatReads))
          ) {
            flatDisjointChecks++
            expect(after(), `Expr.reads miss: ${tx.name} vs ${term.name}`).toStrictEqual(before())
          }
        }
      }
    }

    expect(pairChecks).toBeGreaterThanOrEqual(24_000)
    expect(disjointChecks).toBeGreaterThan(10_000)
    expect(flatDisjointChecks).toBeGreaterThan(10_000)
    expect(placedStepDisjointChecks).toBeGreaterThan(500)
    expect(liftedPlacedDisjointChecks).toBeGreaterThan(500)
    expect(observedChecks).toBeGreaterThan(650)
    expect(compiledNegZeroChecks).toBe(30)
    expect(compiledMoveChecks).toBe(30)
    expect(compiledRecKeyedChecks).toBe(30)
  }, 30_000)
})
