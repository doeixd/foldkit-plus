/**
 * Regression tests for the third footprint soundness pass (2026-12-06).
 * `pnpm mutate packages/metakit/test/soundness-footprints3.mutations.ts`.
 */
import { rmSync, writeFileSync } from 'node:fs'
import { testFolder } from './support/testFolder.js'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Option, Result, Schema } from 'effect'
import { afterAll, describe, expect, it } from 'vitest'
import {
  Arr,
  Bool,
  Eq,
  Expr,
  Opt,
  Path,
  Rec,
  Transition,
  Verdict,
  type NoSupplied,
} from '@doeixd/metakit'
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
import * as Sets from '@doeixd/metakit/sets'
import { wrap } from '../src/ops/core.js'
import { evalNode } from '../src/ops/eval.js'
import { readsOfNode } from '../src/ops/reads.js'
import { readsAt } from './footprintRoots.js'

const folder = testFolder('.lowered-soundness-fp3-')
afterAll(() => rmSync(folder, { recursive: true, force: true }))

let written = 0
const printed = async <F extends (...args: never) => unknown>(
  compiled: F,
): Promise<{ readonly fn: F; readonly source: string }> => {
  const source = Compile.source(compiled)
  const file = join(folder, `fp3-step${written++}.mjs`)
  writeFileSync(file, source)
  const mod: { readonly default: F } = await import(pathToFileURL(file).href)
  return { fn: mod.default, source }
}

const decodeWrites = Schema.decodeUnknownSync(Schema.Array(Machine.ObservedWrite))

describe('H1: eachPatchFold writeChecks are visible to expression, footprint, and lift walkers', () => {
  const Sub = Schema.Struct({ x: Schema.Int })
  const Row = Schema.Struct({
    id: Text.wellFormed,
    sub: Schema.NullOr(Sub),
    qty: Schema.Int,
  })
  const Rows = Arr.keyed(Row, r => r.id)
  const State = Schema.Struct({ rows: Rows })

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
  const ClearSubA = Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.patch(state.rows, 'a', () => ({ sub: null }))],
  })
  const s0 = {
    rows: Keyed.make(Rows, [
      { id: 'a', sub: { x: 1 }, qty: 10 },
      { id: 'b', sub: { x: 2 }, qty: 20 },
    ]),
  }
  const s1 = Result.getOrThrow(Transition.step(ClearSubA, s0, {})).state

  it('exposes nullable ancestor writeChecks through Arr.find over the write expression', () => {
    const writeExpr = wrap<
      {
        readonly state: typeof State.Type
        readonly input: { readonly id: string; readonly n: number }
      },
      ReadonlyArray<typeof Row.Type>
    >(Path.nodeOf(Parent.transitions.SetX.writes[0]!.value))
    const outerTerm = Arr.find(
      writeExpr,
      r => Eq.is(r.id, 'b'),
      r => r.qty,
    )

    const evBefore = evalNode(Path.nodeOf(outerTerm), {
      state: s0,
      input: { id: 'a', n: 5 },
      supplied: {},
    })
    const evAfter = evalNode(Path.nodeOf(outerTerm), {
      state: s1,
      input: { id: 'a', n: 5 },
      supplied: {},
    })
    expect(evBefore).toBe(20)
    expect(Node.isRefusal(evAfter)).toBe(true)

    expect(
      Graph.disjoint(
        Transition.footprint(ClearSubA).writes,
        Graph.readsOf(outerTerm, {
          state: State,
          input: Option.getOrThrow(Parent.transitions.SetX.inputSchema),
        }),
      ),
    ).toBe(false)
    expect(
      Graph.writesOverlapReads(
        Transition.footprint(ClearSubA).writes,
        readsAt(Graph.Root.Env, Expr.reads(outerTerm)),
      ),
    ).toBe(true)
    expect(
      Graph.writesOverlapReads(
        Transition.footprint(ClearSubA).writes,
        readsAt(Graph.Root.Env, readsOfNode(Path.nodeOf(outerTerm))),
      ),
    ).toBe(true)
  })

  it('exposes nullable ancestor writeChecks after Transition.lift at empty path (without .place)', () => {
    const Lifted0 = Transition.lift(
      Path.make<typeof State.Type, typeof State.Type>([]),
      Parent.transitions.SetX,
      { state: State },
    )

    expect(Result.isSuccess(Transition.step(Lifted0, s0, { id: 'a', n: 5 }))).toBe(true)
    expect(Result.isFailure(Transition.step(Lifted0, s1, { id: 'a', n: 5 }))).toBe(true)
    expect(
      Graph.disjoint(Transition.footprint(ClearSubA).writes, Transition.footprint(Lifted0).reads),
    ).toBe(false)
  })

  it('exposes tagged-union variantChecks through outer folds and empty-path Transition.lift', () => {
    const Open = Schema.TaggedStruct('Open', { x: Schema.Int })
    const Closed = Schema.TaggedStruct('Closed', { reason: Text.wellFormed })
    const Mode = Schema.Union([Open, Closed])
    const URow = Schema.Struct({ id: Text.wellFormed, mode: Mode, qty: Schema.Int })
    const URows = Arr.keyed(URow, r => r.id)
    const UState = Schema.Struct({ rows: URows })

    const UChild = Machine.make({
      state: URow,
      transitions: {
        SetModeX: Transition.make({
          state: URow,
          input: Schema.Struct({ n: Schema.Int }),
          apply: ({ state, input }) => [
            Transition.set(
              Path.compose(state, Path.make<typeof URow.Type, number>(['mode', 'x'])),
              input.n,
            ),
          ],
        }),
      },
    })
    const UParent = Machine.make({
      state: UState,
      transitions: { ...Machine.each(Path.from(UState).rows, UChild).transitions },
    })
    const CloseA = Transition.make({
      state: UState,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.patch(state.rows, 'a', () => ({ mode: { _tag: 'Closed', reason: 'done' } })),
      ],
    })
    const u0 = {
      rows: Keyed.make(URows, [
        { id: 'a', mode: { _tag: 'Open', x: 1 }, qty: 10 },
        { id: 'b', mode: { _tag: 'Open', x: 2 }, qty: 20 },
      ]),
    }
    const u1 = Result.getOrThrow(Transition.step(CloseA, u0, {})).state

    const writeExpr = wrap<
      {
        readonly state: typeof UState.Type
        readonly input: { readonly id: string; readonly n: number }
      },
      ReadonlyArray<typeof URow.Type>
    >(Path.nodeOf(UParent.transitions.SetModeX.writes[0]!.value))
    const outerTerm = Arr.find(
      writeExpr,
      r => Eq.is(r.id, 'b'),
      r => r.qty,
    )
    expect(
      evalNode(Path.nodeOf(outerTerm), { state: u0, input: { id: 'a', n: 5 }, supplied: {} }),
    ).toBe(20)
    expect(
      Node.isRefusal(
        evalNode(Path.nodeOf(outerTerm), { state: u1, input: { id: 'a', n: 5 }, supplied: {} }),
      ),
    ).toBe(true)
    expect(
      Graph.disjoint(
        Transition.footprint(CloseA).writes,
        Graph.readsOf(outerTerm, {
          state: UState,
          input: Option.getOrThrow(UParent.transitions.SetModeX.inputSchema),
        }),
      ),
    ).toBe(false)
    expect(
      Graph.writesOverlapReads(
        Transition.footprint(CloseA).writes,
        readsAt(Graph.Root.Env, Expr.reads(outerTerm)),
      ),
    ).toBe(true)

    const Lifted0 = Transition.lift(
      Path.make<typeof UState.Type, typeof UState.Type>([]),
      UParent.transitions.SetModeX,
      { state: UState },
    )
    expect(Result.isSuccess(Transition.step(Lifted0, u0, { id: 'a', n: 5 }))).toBe(true)
    expect(Result.isFailure(Transition.step(Lifted0, u1, { id: 'a', n: 5 }))).toBe(true)
    expect(
      Graph.disjoint(Transition.footprint(CloseA).writes, Transition.footprint(Lifted0).reads),
    ).toBe(false)
  })

  it('does not over-read unrelated sibling fields of a required container ancestor', () => {
    const Deep = Schema.Struct({ x: Schema.Int })
    const Container = Schema.Struct({ deep: Schema.NullOr(Deep), other: Schema.Int })
    const NRow = Schema.Struct({ id: Text.wellFormed, box: Container })
    const NRows = Arr.keyed(NRow, r => r.id)
    const NState = Schema.Struct({ rows: NRows })

    const NChild = Machine.make({
      state: NRow,
      transitions: {
        SetDeepX: Transition.make({
          state: NRow,
          input: Schema.Struct({ n: Schema.Int }),
          apply: ({ state, input }) => [Transition.set(state.box.deep.x, input.n)],
        }),
      },
    })
    const NParent = Machine.make({
      state: NState,
      transitions: { ...Machine.each(Path.from(NState).rows, NChild).transitions },
    })
    const ClearDeepA = Transition.make({
      state: NState,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.patch(state.rows, 'a', r => ({
          box: Rec.with(r.box, { deep: null }),
        })),
      ],
    })
    const Lifted0 = Transition.lift(
      Path.make<typeof NState.Type, typeof NState.Type>([]),
      NParent.transitions.SetDeepX,
      { state: NState },
    )
    expect(
      Graph.disjoint(Transition.footprint(ClearDeepA).writes, Transition.footprint(Lifted0).reads),
    ).toBe(false)
  })
})

describe('H2: Compile.source preserves KeyedHoldKey on Rec.make fields', () => {
  const Item = Schema.Struct({ id: Text.wellFormed, v: Schema.Int })
  const Items = Arr.keyed(Item, i => i.id)
  const Box = Schema.Struct({ items: Items, label: Text.wellFormed })
  const State = Schema.Struct({ x: Schema.Int, box: Box, dyn: Schema.Unknown })

  it('emits the rows of a Rec.make whose repeated key prevents indexing', async () => {
    const T = Transition.make({
      state: State,
      input: Schema.Struct({ n: Schema.Int }),
      apply: ({ state, input }) => [Transition.set(state.x, input.n)],
      emits: () => [
        Transition.emit('BoxBuilt', {
          box: Rec.make(Box, {
            items: [
              { id: 'a', v: 1 },
              { id: 'a', v: 2 },
            ],
            label: 'hi',
          }),
        }),
      ],
    })
    const compiled = Compile.transition(T)
    const { fn: lowered } = await printed(compiled)
    const s0 = { x: 0, box: { items: Lowered.keyed('id', []), label: '' }, dyn: null }

    const rStep = Transition.step(
      T,
      { x: 0, box: { items: Keyed.empty(Items), label: '' }, dyn: null },
      { n: 5 },
    )
    const rIn = compiled(s0, { n: 5 })
    const rOut = lowered(s0, { n: 5 })

    const emitted = [
      {
        _tag: 'BoxBuilt',
        box: {
          items: [
            { id: 'a', v: 1 },
            { id: 'a', v: 2 },
          ],
          label: 'hi',
        },
      },
    ]
    expect(Result.isSuccess(rStep) && rStep.success.emitted).toEqual(emitted)
    expect(rIn.ok && rIn.emitted).toEqual(emitted)
    expect(rOut.ok && rOut.emitted).toEqual(emitted)
  })

  it("a repeated key in a guard's record cannot refuse the guard", async () => {
    const T = Transition.make({
      state: State,
      input: Schema.Struct({ n: Schema.Int }),
      when: () =>
        Bool.not(
          Opt.isNone(
            Rec.make(Box, {
              items: [
                { id: 'a', v: 1 },
                { id: 'a', v: 2 },
              ],
              label: 'hi',
            }),
          ),
        ),
      apply: ({ state, input }) => [Transition.set(state.x, input.n)],
    })
    const compiled = Compile.transition(T)
    const { fn: lowered } = await printed(compiled)
    const s0 = { x: 0, box: { items: Lowered.keyed('id', []), label: '' }, dyn: null }

    const rIn = compiled(s0, { n: 5 })
    const rOut = lowered(s0, { n: 5 })
    expect(rIn.ok && rIn.state.x).toBe(5)
    expect(rOut.ok && rOut.state.x).toBe(5)
  })

  it('gives a keyed field of Rec.make as its rows, in emits and at a place that declares no key', async () => {
    const TValid = Transition.make({
      state: State,
      input: Schema.Struct({ n: Schema.Int }),
      apply: ({ state, input }) => [
        Transition.set(state.x, input.n),
        Transition.set(state.dyn, Rec.make(Box, { items: [{ id: 'a', v: 1 }], label: 'hi' })),
      ],
      emits: () => [
        Transition.emit('BoxBuilt', {
          box: Rec.make(Box, { items: [{ id: 'a', v: 1 }], label: 'hi' }),
        }),
      ],
    })
    const compiled = Compile.transition(TValid)
    const { fn: lowered } = await printed(compiled)
    const s0 = { x: 0, box: { items: Lowered.keyed('id', []), label: '' }, dyn: null }

    const rIn = compiled(s0, { n: 5 })
    const rOut = lowered(s0, { n: 5 })
    expect(rIn.ok).toBe(true)
    expect(rOut.ok).toBe(true)
    if (rIn.ok && rOut.ok) {
      const box = { items: [{ id: 'a', v: 1 }], label: 'hi' }
      for (const { emitted, state } of [rIn, rOut]) {
        expect(emitted).toStrictEqual([{ _tag: 'BoxBuilt', box }])
        expect(state.dyn).toStrictEqual(box)
      }
    }
  })

  it('emits rows or null from a keyed field and checks the destination key only on storage', async () => {
    const OptBox = Schema.Struct({ items: Schema.Option(Items), label: Text.wellFormed })
    const OtherItems = Arr.keyed(Item, i => i.v)
    const S2 = Schema.Struct({ other: OtherItems, x: Schema.Int })

    const TNull = Transition.make({
      state: S2,
      input: Schema.Struct({ useNull: Schema.Boolean }),
      apply: ({ state }) => [Transition.set(state.x, 1)],
      // @ts-expect-error: the refused `items` below leaves `box` over no known environment, so the emit is refused too
      emits: ({ state, input }) => [
        Transition.emit('OptBuilt', {
          box: Rec.make(OptBox, {
            // @ts-expect-error: deliberately passing a differently-keyed list
            items: Expr.when(input.useNull, { then: null, else: state.other }),
            label: 'ok',
          }),
        }),
      ],
    })
    const compiled = Compile.transition(TNull)
    const { fn: lowered } = await printed(compiled)

    const sUnique = {
      other: Lowered.keyed('v', [
        { id: 'a', v: 1 },
        { id: 'b', v: 2 },
      ]),
      x: 0,
    }
    const rNullIn = compiled(sUnique, { useNull: true })
    const rNullOut = lowered(sUnique, { useNull: true })
    for (const run of [rNullIn, rNullOut])
      expect(run.ok && run.emitted).toStrictEqual([
        { _tag: 'OptBuilt', box: { items: null, label: 'ok' } },
      ])

    const sDupId = {
      other: Lowered.keyed('v', [
        { id: 'same', v: 1 },
        { id: 'same', v: 2 },
      ]),
      x: 0,
    }
    for (const state of [sUnique, sDupId])
      for (const run of [compiled, lowered]) {
        const result = run(state, { useNull: false })
        expect(result.ok && result.emitted).toStrictEqual([
          { _tag: 'OptBuilt', box: { items: state.other.toArray(), label: 'ok' } },
        ])
      }
    const byId = { _tag: 'Keyed', field: 'id' } as const
    expect(Lowered.holdKeyed(sUnique.other, byId)).toMatchObject({ keyField: 'id' })
    expect(() => Lowered.holdKeyed(sDupId.other, byId)).toThrow(
      expect.objectContaining({ reason: 'duplicate-key' }),
    )
  })

  it('gives the rows of a Rec.make field keyed by two fields', async () => {
    const StructItems = Arr.keyed(
      Item,
      Key.by(i => [i.id, i.v]),
    )
    const StructBox = Schema.Struct({ items: StructItems })
    const S3 = Schema.Struct({ x: Schema.Int })
    const T = Transition.make({
      state: S3,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.x, 1)],
      emits: () => [
        Transition.emit('Made', {
          box: Rec.make(StructBox, { items: [{ id: 'a', v: 1 }] }),
        }),
      ],
    })
    const compiled = Compile.transition(T)
    const { fn: lowered } = await printed(compiled)
    for (const run of [compiled, lowered]) {
      const result = run({ x: 0 }, {})
      expect(result.ok && result.emitted[0]!.box.items).toStrictEqual([{ id: 'a', v: 1 }])
    }
  })

  it('indexes a list keyed by two fields by both, where a step writes it', async () => {
    const StructItems = Arr.keyed(
      Item,
      Key.by(i => [i.id, i.v]),
    )
    const T = Transition.make({
      state: Schema.Struct({ items: StructItems }),
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.set(state.items, [
          { id: 'a', v: 1 },
          { id: 'a', v: 2 },
        ]),
      ],
    })
    const compiled = Compile.transition(T)
    const { fn: lowered } = await printed(compiled)
    for (const run of [compiled, lowered]) {
      const result = run({ items: Keyed.empty(StructItems) }, {})
      expect(result.ok && [...result.state.items]).toEqual([
        { id: 'a', v: 1 },
        { id: 'a', v: 2 },
      ])
    }
  })

  it('gives the rows of a Rec.make field keyed by an Option, which no write indexes', async () => {
    const OptRow = Schema.Struct({ id: Schema.Option(Text.wellFormed), v: Schema.Int })
    const OptItems = Arr.keyed(OptRow, i => i.id)
    const OptBox = Schema.Struct({ items: OptItems })
    const S4 = Schema.Struct({ x: Schema.Int, raw: Schema.Array(OptRow) })
    const T = Transition.make({
      state: S4,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.x, 1)],
      emits: ({ state }) => [
        Transition.emit('Made', {
          box: Rec.make(OptBox, { items: state.raw }),
        }),
      ],
    })
    const compiled = Compile.transition(T)
    const { fn: lowered } = await printed(compiled)
    const start = {
      x: 0,
      raw: [
        { id: Option.some('a'), v: 1 },
        { id: Option.none(), v: 2 },
      ],
    }
    const emitted = [
      {
        _tag: 'Made',
        box: {
          items: [
            { id: 'a', v: 1 },
            { id: null, v: 2 },
          ],
        },
      },
    ]
    expect(Result.getOrThrow(Transition.step(T, start, {})).emitted).toStrictEqual(emitted)
    const page: Compile.Held<typeof S4.Type> = {
      x: 0,
      raw: [
        { id: { _tag: 'Some', value: 'a' }, v: 1 },
        { id: { _tag: 'None' }, v: 2 },
      ],
    }
    for (const result of [compiled(start, {}), lowered(page, {})]) {
      expect(result.ok && result.emitted).toStrictEqual(emitted)
    }
  })
})

describe('H3: applyObserved and lowered/observed preserve Sets on renamed and new keyed rows', () => {
  const RowSet = Schema.Struct({
    id: Text.wellFormed,
    tags: Sets.of(Schema.Int),
    flag: Schema.Boolean,
  })
  const RowsSet = Arr.keyed(RowSet, r => r.id)
  const State = Schema.Struct({ rows: RowsSet })
  const s0 = {
    rows: Keyed.make(RowsSet, [
      { id: 'a', tags: new Set([1, 2]), flag: true },
      { id: 'b', tags: new Set([3]), flag: false },
    ]),
  }

  const assertObservedParity = (
    transition: Transition.Transition<typeof State.Type, {}, never, Path.EnvOf<NoSupplied>, never>,
    before = s0,
  ) => {
    const stepped = Result.getOrThrow(Transition.step(transition, before, {})).state
    const obs = Result.getOrThrow(Machine.stepObserved(transition, before, {}))
    const decoded = decodeWrites(JSON.parse(JSON.stringify(obs.writes)))

    const repInMem = Machine.applyObserved(before, obs.writes)
    const repJson = Machine.applyObserved(before, decoded)
    const repLowInMem = LoweredObserved.applyObserved(before, obs.writes)
    const repLowJson = LoweredObserved.applyObserved(before, decoded)

    expect(Schema.is(State)(stepped)).toBe(true)
    expect(Schema.is(State)(repInMem)).toBe(true)
    expect(Schema.is(State)(repJson)).toBe(true)
    expect(repInMem.rows.toArray()).toEqual(stepped.rows.toArray())
    expect(repJson.rows.toArray()).toEqual(stepped.rows.toArray())
    expect(repLowInMem.rows.toArray()).toEqual(stepped.rows.toArray())
    expect(repLowJson.rows.toArray()).toEqual(stepped.rows.toArray())
    for (const row of repInMem.rows.toArray()) expect(row.tags).toBeInstanceOf(Set)
    for (const row of repJson.rows.toArray()) expect(row.tags).toBeInstanceOf(Set)
    for (const row of repLowInMem.rows.toArray()) expect(row.tags).toBeInstanceOf(Set)
    for (const row of repLowJson.rows.toArray()) expect(row.tags).toBeInstanceOf(Set)
  }

  it('preserves Set across patchWhere scalar key rename', () => {
    const T = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.patchWhere(
          state.rows,
          r => r.flag,
          () => ({ id: 'c' }),
        ),
      ],
    })
    assertObservedParity(T)
  })

  it('preserves Set across setAt key change, append, and insert', () => {
    const TSetAt = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.setAt(state.rows, 0, Rec.make(RowSet, { id: 'c', tags: [9, 10], flag: true })),
      ],
    })
    const TAppend = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.append(state.rows, { id: 'c', tags: [9, 10], flag: true })],
    })
    const TInsert = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.insert(state.rows, { id: 'c', tags: [9, 10], flag: true })],
    })
    assertObservedParity(TSetAt)
    assertObservedParity(TAppend)
    assertObservedParity(TInsert)
  })

  it('preserves Set across nested Machine.each inner key rename', () => {
    const Group = Schema.Struct({ gid: Text.wellFormed, items: RowsSet })
    const Groups = Arr.keyed(Group, g => g.gid)
    const NestedState = Schema.Struct({ groups: Groups })

    const Inner = Machine.make({
      state: RowSet,
      transitions: {
        Rename: Transition.make({
          state: RowSet,
          input: Schema.Struct({ nextId: Text.wellFormed }),
          apply: ({ state, input }) => [Transition.set(state.id, input.nextId)],
        }),
      },
    })
    const GroupMachine = Machine.make({
      state: Group,
      transitions: { ...Machine.each(Path.from(Group).items, Inner).transitions },
    })
    const Outer = Machine.make({
      state: NestedState,
      transitions: { ...Machine.each(Path.from(NestedState).groups, GroupMachine).transitions },
    })
    const before = {
      groups: Keyed.make(Groups, [
        {
          gid: 'g1',
          items: Keyed.make(RowsSet, [{ id: 'a', tags: new Set([1, 2]), flag: true }]),
        },
      ]),
    }
    const input = { gid: 'g1', id: 'a', nextId: 'b' }
    const stepped = Result.getOrThrow(
      Transition.step(Outer.transitions.Rename, before, input),
    ).state
    const obs = Result.getOrThrow(Machine.stepObserved(Outer.transitions.Rename, before, input))
    const decoded = decodeWrites(JSON.parse(JSON.stringify(obs.writes)))

    const repInMem = Machine.applyObserved(before, obs.writes)
    const repJson = Machine.applyObserved(before, decoded)
    const repLow = LoweredObserved.applyObserved(before, decoded)

    expect(repInMem.groups.toArray()[0]!.items.toArray()[0]!.tags).toBeInstanceOf(Set)
    expect(repJson.groups.toArray()[0]!.items.toArray()[0]!.tags).toBeInstanceOf(Set)
    expect(repLow.groups.toArray()[0]!.items.toArray()[0]!.tags).toBeInstanceOf(Set)
    expect(repInMem.groups.toArray()[0]!.items.toArray()).toEqual(
      stepped.groups.toArray()[0]!.items.toArray(),
    )
    expect(repJson.groups.toArray()[0]!.items.toArray()).toEqual(
      stepped.groups.toArray()[0]!.items.toArray(),
    )
    expect(repLow.groups.toArray()[0]!.items.toArray()).toEqual(
      stepped.groups.toArray()[0]!.items.toArray(),
    )
  })

  it('preserves Set on a standalone keyed-insert into a non-empty keyed list', () => {
    const writes: ReadonlyArray<Machine.ObservedWrite> = [
      {
        kind: 'keyed-insert',
        path: ['rows'],
        key: { field: 'id', value: 'c' },
        index: 1,
        value: { id: 'c', tags: [7, 8], flag: true },
      },
    ]
    const repInterp = Machine.applyObserved(s0, writes)
    const repLow = LoweredObserved.applyObserved(s0, writes)
    expect(repInterp.rows.toArray()[1]!.tags).toBeInstanceOf(Set)
    expect(repInterp.rows.toArray()[1]!.tags).toEqual(new Set([7, 8]))
    expect(repLow.rows.toArray()[1]!.tags).toBeInstanceOf(Set)
    expect(repLow.rows.toArray()[1]!.tags).toEqual(new Set([7, 8]))
  })

  it('matches tagged-union variants when rebuilding Sets on appended rows', () => {
    const VarA = Schema.TaggedStruct('A', { list: Schema.Array(Schema.Int) })
    const VarB = Schema.TaggedStruct('B', { list: Sets.of(Schema.Int) })
    const URow = Schema.Struct({ id: Text.wellFormed, body: Schema.Union([VarA, VarB]) })
    const URows = Arr.keyed(URow, r => r.id)
    const UState = Schema.Struct({ rows: URows })

    const before = {
      rows: Keyed.make(URows, [
        { id: 'a', body: { _tag: 'A', list: [1, 2] } },
        { id: 'b', body: { _tag: 'B', list: new Set([3]) } },
      ]),
    }
    const TAppendB = Transition.make({
      state: UState,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.append(state.rows, {
          id: 'b2',
          body: Rec.make(VarB, { list: [4, 5] }),
        }),
      ],
    })
    const obs = Result.getOrThrow(Machine.stepObserved(TAppendB, before, {}))
    const decoded = decodeWrites(JSON.parse(JSON.stringify(obs.writes)))
    const repInterp = Machine.applyObserved(before, decoded)
    const repLow = LoweredObserved.applyObserved(before, decoded)

    expect(Array.isArray(repInterp.rows.toArray()[0]!.body.list)).toBe(true)
    expect(repInterp.rows.toArray()[2]!.body.list).toBeInstanceOf(Set)
    expect(repInterp.rows.toArray()[2]!.body.list).toEqual(new Set([4, 5]))
    expect(Array.isArray(repLow.rows.toArray()[0]!.body.list)).toBe(true)
    expect(repLow.rows.toArray()[2]!.body.list).toBeInstanceOf(Set)
    expect(repLow.rows.toArray()[2]!.body.list).toEqual(new Set([4, 5]))
  })
})

describe('H4: Pairs.commutes refuses True when patch writes into a nested keyed row field or renames a key', () => {
  const Item = Schema.Struct({ iid: Text.wellFormed, v: Schema.Int })
  const Items = Arr.keyed(Item, i => i.iid)
  const Row = Schema.Struct({
    id: Text.wellFormed,
    items: Items,
    a: Schema.Int,
    flag: Schema.Boolean,
  })
  const Rows = Arr.keyed(Row, r => r.id)
  const State = Schema.Struct({ rows: Rows })

  it('returns Unknown when patch assigns an unkeyed array Path to a nested Arr.keyed field beside remove', () => {
    const T_patchItems = Transition.make({
      state: State,
      input: Schema.Struct({ badItems: Schema.Array(Item) }),
      apply: ({ state, input }) => [
        Transition.patch(state.rows, 'x', () => ({ items: input.badItems })),
      ],
    })
    const T_removeX = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.remove(state.rows, 'x')],
    })

    const s0 = {
      rows: Keyed.make(Rows, [{ id: 'x', items: Keyed.empty(Items), a: 1, flag: true }]),
    }
    const dupInp = {
      badItems: [
        { iid: 'k', v: 1 },
        { iid: 'k', v: 2 },
      ],
    }
    const ab = Result.flatMap(Transition.step(T_patchItems, s0, dupInp), r =>
      Transition.step(T_removeX, r.state, {}),
    )
    const ba = Result.flatMap(Transition.step(T_removeX, s0, {}), r =>
      Transition.step(T_patchItems, r.state, dupInp),
    )
    expect(Result.isFailure(ab)).toBe(true)
    expect(Result.isSuccess(ba)).toBe(true)
    expect(Verdict.isUnknown(Pairs.commutes(T_patchItems, T_removeX))).toBe(true)
    expect(Verdict.isUnknown(Pairs.commutes(T_removeX, T_patchItems))).toBe(true)
  })

  it('returns Unknown when patch assigns a differently-keyed list or plain literal array to a nested Arr.keyed field beside remove', () => {
    const OtherItems = Arr.keyed(Item, i => i.v)
    const T_otherKey = Transition.make({
      state: State,
      input: Schema.Struct({ items: OtherItems }),
      apply: ({ state, input }) => [
        // @ts-expect-error: deliberately assigning a differently-keyed list to verify Pairs.commutes refuses True
        Transition.patch(state.rows, 'x', () => ({ items: input.items })),
      ],
    })
    const T_litDup = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.patch(state.rows, 'x', () => ({
          items: [
            { iid: 'k', v: 1 },
            { iid: 'k', v: 2 },
          ],
        })),
      ],
    })
    const T_removeX = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.remove(state.rows, 'x')],
    })

    // The patch can refuse on a duplicate iid before the shared Schema check is considered.
    expect(Pairs.commutes(T_otherKey, T_removeX)).toMatchObject({
      _tag: 'Unknown',
      reason: expect.stringContaining('a patch and a removeWhere of "rows" do not decide'),
    })
    expect(Verdict.isUnknown(Pairs.commutes(T_litDup, T_removeX))).toBe(true)
  })

  it('keeps True when patch assigns an already-keyed list of the same key beside remove', () => {
    const T_goodItems = Transition.make({
      state: State,
      input: Schema.Struct({ goodItems: Items }),
      apply: ({ state, input }) => [
        Transition.patch(state.rows, 'x', () => ({ items: input.goodItems })),
      ],
    })
    const T_removeX = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.remove(state.rows, 'x')],
    })
    expect(Verdict.isTrue(Pairs.commutes(T_goodItems, T_removeX))).toBe(true)
  })

  it('returns Unknown when patch renames the outer keyed list key beside removeWhere on another field', () => {
    const T_rename = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.patch(state.rows, 'x', () => ({ id: 'y' }))],
    })
    const T_removeFlag = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.removeWhere(state.rows, r => r.flag)],
    })
    const s0 = {
      rows: Keyed.make(Rows, [
        { id: 'x', items: Keyed.empty(Items), a: 1, flag: false },
        { id: 'y', items: Keyed.empty(Items), a: 2, flag: true },
      ]),
    }
    const ab = Result.flatMap(Transition.step(T_rename, s0, {}), r =>
      Transition.step(T_removeFlag, r.state, {}),
    )
    const ba = Result.flatMap(Transition.step(T_removeFlag, s0, {}), r =>
      Transition.step(T_rename, r.state, {}),
    )
    expect(Result.isFailure(ab)).toBe(true)
    expect(Result.isSuccess(ba)).toBe(true)
    expect(Verdict.isUnknown(Pairs.commutes(T_rename, T_removeFlag))).toBe(true)
  })

  it('walks a machine with nested keyed patch + remove and reports the refusal difference', () => {
    const SmallId = Schema.Literals(['k1', 'k2'])
    const SmallItem = Schema.Struct({ iid: SmallId, v: Schema.Int })
    const SmallItems = Arr.keyed(SmallItem, i => i.iid)
    const SmallRow = Schema.Struct({ id: Schema.Literals(['x', 'y']), items: SmallItems })
    const SmallRows = Arr.keyed(SmallRow, r => r.id)
    const SmallState = Schema.Struct({ rows: SmallRows })

    const PatchItems = Transition.make({
      state: SmallState,
      input: Schema.Struct({
        badItems: Schema.Array(SmallItem).check(Schema.isMinLength(2), Schema.isMaxLength(3)),
      }),
      apply: ({ state, input }) => [
        Transition.patch(state.rows, 'x', () => ({ items: input.badItems })),
      ],
    })
    const RemoveX = Transition.make({
      state: SmallState,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.remove(state.rows, 'x')],
    })
    const M = Machine.make({
      state: SmallState,
      transitions: { PatchItems, RemoveX },
    })
    expect(Verdict.isUnknown(Pairs.commutes(PatchItems, RemoveX))).toBe(true)
    const walk = Pairs.walkPair(M, [M.transitions.PatchItems, M.transitions.RemoveX], {
      runs: 80,
    })
    expect(walk._tag).toBe('Broken')
    if (walk._tag === 'Broken') {
      expect(walk.reason).toContain('which step was refused')
    }
  })
})
