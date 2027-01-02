/**
 * Tests and seeded property for the single Schema-driven hold plan (decision
 * rows 174 & 175), closing:
 * - Machine soundness review (2026-12-06) H6, H9, H10
 * - Machine core review (2026-12-06) H2, H4, H5
 *
 * Mutations: `pnpm mutate packages/metakit/test/hold-plan.mutations.ts`.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Path, Rec, Sets, Transition } from '@doeixd/metakit'
import { Text } from '@doeixd/metakit/domain'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'

const Item = Schema.Struct({
  id: Schema.String,
  qty: Schema.Int,
})
const Items = Arr.keyed(Item, each => each.id)

const GridRow = Schema.Struct({
  tenant: Text.wellFormed,
  sku: Text.wellFormed,
  qty: Schema.Int,
})
const Grid = Arr.keyed(
  GridRow,
  Key.by(each => [each.tenant, each.sku] as const),
)

// ---------------------------------------------------------------------------
// H6 (soundness) / H2 (core review): Machine.states child start states
// ---------------------------------------------------------------------------
describe('H6 / Core H2: Machine.states preserves Option, Sets.of and nested Keyed in child start states', () => {
  it('preserves Option.some, Option.none, and Sets.of on entering a state holding a child machine', () => {
    const ChildState = Schema.Struct({
      opt: Schema.Option(Schema.Number),
      noneOpt: Schema.Option(Schema.String),
      tags: Sets.of(Schema.String),
    })
    const Child = Machine.make({
      state: ChildState,
      start: {
        opt: Option.some(7),
        noneOpt: Option.none(),
        tags: new Set(['b', 'a']),
      },
      transitions: {
        AddTag: Transition.make({
          state: ChildState,
          input: Schema.Struct({ tag: Schema.String }),
          apply: ({ state, input }) => [Transition.include(state.tags, input.tag)],
        }),
      },
    })
    const Parent = Machine.make({
      states: Machine.states({
        Idle: {},
        Running: { child: Child },
      }),
      start: ({ state }) => state.Idle(),
      transitions: ({ state, from }) => ({
        Start: from(state.Idle).to(state.Running),
      }),
    })

    const entered = Result.getOrThrow(
      Machine.dispatch(Parent, Parent.states.Idle(), { _tag: 'Start', input: {} }),
    )
    expect(Schema.is(Parent.stateSchema)(entered.state)).toBe(true)
    expect(entered.state._tag).toBe('Running')
    if (entered.state._tag !== 'Running') return
    expect(Option.isOption(entered.state.child.opt)).toBe(true)
    expect(entered.state.child.opt).toEqual(Option.some(7))
    expect(Option.isOption(entered.state.child.noneOpt)).toBe(true)
    expect(entered.state.child.noneOpt).toEqual(Option.none())
    expect(entered.state.child.tags).toBeInstanceOf(Set)
    expect([...entered.state.child.tags].sort()).toEqual(['a', 'b'])

    // Subsequent Transition.include on the entered child must succeed.
    const added = Result.getOrThrow(
      Machine.dispatch(Parent, entered.state, { _tag: 'AddTag', input: { tag: 'c' } }),
    )
    expect(Schema.is(Parent.stateSchema)(added.state)).toBe(true)
    if (added.state._tag !== 'Running') return
    expect(added.state.child.tags).toBeInstanceOf(Set)
    expect([...added.state.child.tags].sort()).toEqual(['a', 'b', 'c'])
  })

  it('preserves Option(Keyed), Array<{ rows: Keyed }>, and Sets.of inside Keyed rows in child start states', () => {
    const RichRow = Schema.Struct({
      id: Schema.String,
      tags: Sets.of(Schema.String),
    })
    const RichRows = Arr.keyed(RichRow, each => each.id)
    const ChildState = Schema.Struct({
      optRows: Schema.Option(Items),
      groups: Schema.Array(Schema.Struct({ rows: Items })),
      rich: RichRows,
      grid: Schema.Option(Grid),
    })
    const Child = Machine.make({
      state: ChildState,
      start: {
        optRows: Option.some(Keyed.make(Items, [{ id: 'a', qty: 1 }])),
        groups: [{ rows: Keyed.make(Items, [{ id: 'g1', qty: 2 }]) }],
        rich: Keyed.make(RichRows, [{ id: 'r1', tags: new Set(['x', 'y']) }]),
        grid: Option.some(Keyed.make(Grid, [{ tenant: 't1', sku: 's1', qty: 3 }])),
      },
      transitions: {
        Noop: Transition.make({
          state: ChildState,
          input: Schema.Struct({}),
          apply: () => [],
        }),
      },
    })
    const Parent = Machine.make({
      states: Machine.states({
        Idle: {},
        Active: { child: Child },
      }),
      start: ({ state }) => state.Idle(),
      transitions: ({ state, from }) => ({
        Enter: from(state.Idle).to(state.Active),
      }),
    })

    const entered = Result.getOrThrow(
      Machine.dispatch(Parent, Parent.states.Idle(), { _tag: 'Enter', input: {} }),
    )
    expect(Schema.is(Parent.stateSchema)(entered.state)).toBe(true)
    if (entered.state._tag !== 'Active') return
    const { child } = entered.state
    expect(Option.isSome(child.optRows)).toBe(true)
    if (Option.isSome(child.optRows)) {
      expect(Keyed.isKeyed(child.optRows.value)).toBe(true)
      expect(Keyed.toArray(child.optRows.value)).toEqual([{ id: 'a', qty: 1 }])
    }
    expect(Keyed.isKeyed(child.groups[0]!.rows)).toBe(true)
    expect(Keyed.toArray(child.groups[0]!.rows)).toEqual([{ id: 'g1', qty: 2 }])
    expect(Keyed.isKeyed(child.rich)).toBe(true)
    const firstRich = Keyed.toArray(child.rich)[0]!
    expect(firstRich.tags).toBeInstanceOf(Set)
    expect([...firstRich.tags].sort()).toEqual(['x', 'y'])
    expect(Option.isSome(child.grid)).toBe(true)
    if (Option.isSome(child.grid)) {
      expect(Keyed.isKeyed(child.grid.value)).toBe(true)
      expect(Keyed.toArray(child.grid.value)).toEqual([{ tenant: 't1', sku: 's1', qty: 3 }])
    }
  })

  it('preserves Option and Sets.of in a states-machine child placed inside another states machine', () => {
    const Child = Machine.make({
      states: Machine.states({
        Ready: {
          note: Schema.Option(Schema.String),
          tags: Sets.of(Schema.String),
          count: Schema.Int,
        },
      }),
      start: ({ state }) =>
        state.Ready({ note: Option.some('hi'), tags: new Set(['init']), count: 0 }),
    })
    const Parent = Machine.make({
      states: Machine.states({
        Idle: {},
        Active: { child: Child },
      }),
      start: ({ state }) => state.Idle(),
      transitions: ({ state, from }) => ({
        Activate: from(state.Idle).to(state.Active),
      }),
    })
    const entered = Result.getOrThrow(
      Machine.dispatch(Parent, Parent.states.Idle(), { _tag: 'Activate', input: {} }),
    )
    expect(Schema.is(Parent.stateSchema)(entered.state)).toBe(true)
    if (entered.state._tag !== 'Active') return
    expect(entered.state.child.note).toEqual(Option.some('hi'))
    expect(entered.state.child.tags).toBeInstanceOf(Set)
    expect([...entered.state.child.tags]).toEqual(['init'])
  })
})

// ---------------------------------------------------------------------------
// H9 (soundness) / H5(1) (core review): absent optionalKey(Option(T))
// ---------------------------------------------------------------------------
describe('H9 / Core H5(1): writing to absent Schema.optionalKey(Schema.Option(T)) wraps in Option.some', () => {
  const OptState = Schema.Struct({
    opt: Schema.optionalKey(Schema.Option(Schema.Int)),
  })

  it('wraps in Option.some on Transition.set, leaves absent on null, and transitions present to Option.none', () => {
    const SetOpt = Transition.make({
      state: OptState,
      input: Schema.Struct({ v: Schema.NullOr(Schema.Int) }),
      apply: ({ state, input }) => [Transition.set(state.opt, input.v)],
    })

    // Absent -> non-null wraps in Option.some
    const set5 = Result.getOrThrow(Transition.step(SetOpt, {}, { v: 5 }))
    expect(Schema.is(OptState)(set5.state)).toBe(true)
    expect(Option.isOption(set5.state.opt)).toBe(true)
    expect(set5.state.opt).toEqual(Option.some(5))

    // Absent -> null stays absent with reference identity
    const empty: typeof OptState.Type = {}
    const setNull = Result.getOrThrow(Transition.step(SetOpt, empty, { v: null }))
    expect(setNull.state).toBe(empty)
    expect(Object.hasOwn(setNull.state, 'opt')).toBe(false)

    // Present Some -> same value preserves reference identity
    const same = Result.getOrThrow(Transition.step(SetOpt, set5.state, { v: 5 }))
    expect(same.state).toBe(set5.state)

    // Present Some -> null becomes Option.none()
    const cleared = Result.getOrThrow(Transition.step(SetOpt, set5.state, { v: null }))
    expect(Schema.is(OptState)(cleared.state)).toBe(true)
    expect(cleared.state.opt).toEqual(Option.none())

    // Present None -> null preserves reference identity
    const stillNone = Result.getOrThrow(Transition.step(SetOpt, cleared.state, { v: null }))
    expect(stillNone.state).toBe(cleared.state)
  })

  it('wraps in Option.some on Transition.opaque writing Option.some to absent optionalKey(Option)', () => {
    const OpSet = Transition.opaque({
      name: 'SetOpt',
      state: OptState,
      input: Schema.Struct({ v: Schema.Int }),
      reads: () => [],
      writes: ({ state }) => [state.opt],
      run: (_state, input) => ({ opt: Option.some(input.v) }),
    })
    const res = Result.getOrThrow(Transition.step(OpSet, {}, { v: 7 }))
    expect(Schema.is(OptState)(res.state)).toBe(true)
    expect(res.state.opt).toEqual(Option.some(7))

    // Deleting an optionalKey(Option) via opaque still deletes the key
    const OpDel = Transition.opaque({
      name: 'DelOpt',
      state: OptState,
      input: Schema.Struct({}),
      reads: () => [],
      writes: ({ state }) => [state.opt],
      run: () => ({}),
    })
    const deleted = Result.getOrThrow(Transition.step(OpDel, res.state, {}))
    expect(Schema.is(OptState)(deleted.state)).toBe(true)
    expect(Object.hasOwn(deleted.state, 'opt')).toBe(false)
  })

  it('wraps in Option.some on Transition.patch and Machine.each over rows with absent optionalKey(Option)', () => {
    const Row = Schema.Struct({
      id: Schema.String,
      opt: Schema.optionalKey(Schema.Option(Schema.Int)),
    })
    const PlainState = Schema.Struct({ rows: Schema.Array(Row) })
    const PatchPlain = Transition.make({
      state: PlainState,
      input: Schema.Struct({ v: Schema.Int }),
      apply: ({ state, input }) => [Transition.patch(state.rows, 'a', () => ({ opt: input.v }))],
    })
    const plainRes = Result.getOrThrow(
      Transition.step(PatchPlain, { rows: [{ id: 'a' }] }, { v: 9 }),
    )
    expect(Schema.is(PlainState)(plainRes.state)).toBe(true)
    expect(plainRes.state.rows[0]!.opt).toEqual(Option.some(9))

    const KeyedRows = Arr.keyed(Row, each => each.id)
    const KeyedState = Schema.Struct({ rows: KeyedRows })
    const Child = Machine.make({
      state: Row,
      transitions: {
        SetOpt: Transition.make({
          state: Row,
          input: Schema.Struct({ v: Schema.Int }),
          apply: ({ state, input }) => [Transition.set(state.opt, input.v)],
        }),
      },
    })
    const placed = Machine.each(Path.from(KeyedState).rows, Child)
    const start = { rows: Keyed.make(KeyedRows, [{ id: 'a' }]) }
    const placedRes = Result.getOrThrow(
      Transition.step(placed.transitions.SetOpt, start, { id: 'a', v: 11 }),
    )
    expect(Schema.is(KeyedState)(placedRes.state)).toBe(true)
    expect(Keyed.toArray(placedRes.state.rows)[0]!.opt).toEqual(Option.some(11))

    const Parent = Machine.compose({
      state: KeyedState,
      transitions: {},
      children: { Row: placed },
    })
    const eachRes = Result.getOrThrow(
      Machine.dispatch(Parent, start, { _tag: 'RowSetOpt', input: { id: 'a', v: 11 } }),
    )
    expect(Schema.is(KeyedState)(eachRes.state)).toBe(true)
    expect(Keyed.toArray(eachRes.state.rows)[0]!.opt).toEqual(Option.some(11))
  })

  it('wraps in Option.some on Machine.states self-transition and respects differing union variants', () => {
    const M = Machine.make({
      states: Machine.states({
        A: { opt: Schema.optionalKey(Schema.Option(Schema.Int)) },
        B: { opt: Schema.Int },
      }),
      start: ({ state }) => state.A({}),
      transitions: ({ state, from }) => ({
        SetA: from(state.A).to(state.A, () => ({ opt: 5 })),
        SetB: from(state.B).to(state.B, () => ({ opt: 5 })),
      }),
    })

    const resA = Result.getOrThrow(Machine.dispatch(M, M.states.A({}), { _tag: 'SetA', input: {} }))
    expect(Schema.is(M.stateSchema)(resA.state)).toBe(true)
    if (resA.state._tag !== 'A') return
    expect(resA.state.opt).toEqual(Option.some(5))

    const resB = Result.getOrThrow(
      Machine.dispatch(M, M.states.B({ opt: 1 }), { _tag: 'SetB', input: {} }),
    )
    expect(Schema.is(M.stateSchema)(resB.state)).toBe(true)
    if (resB.state._tag !== 'B') return
    expect(resB.state.opt).toBe(5)
  })
})

// ---------------------------------------------------------------------------
// H10 (soundness) / H5(2..5) (core review): Option(Keyed), Option(Struct(Set)),
// Tuple([NullOr(Keyed), Int]), Sets.of & Keyed inside rows, shared union fields
// ---------------------------------------------------------------------------
describe('H10 / Core H5(2..5): nested Keyed, Key.by, Sets.of, Option, tuples and shared union fields', () => {
  it('rebuilds Schema.Option(Arr.keyed) from None and Some and refuses duplicate keys', () => {
    const State = Schema.Struct({
      optRows: Schema.Option(Items),
      optGrid: Schema.optionalKey(Schema.Option(Grid)),
    })
    const SetRows = Transition.make({
      state: State,
      input: Schema.Struct({ rows: Schema.Array(Item) }),
      apply: ({ state, input }) => [Transition.set(state.optRows, input.rows)],
    })
    const SetGrid = Transition.make({
      state: State,
      input: Schema.Struct({ rows: Schema.Array(GridRow) }),
      apply: ({ state, input }) => [Transition.set(state.optGrid, input.rows)],
    })

    // From None: valid rows -> Option.some(Keyed)
    const fromNone = Result.getOrThrow(
      Transition.step(SetRows, { optRows: Option.none() }, { rows: [{ id: 'a', qty: 1 }] }),
    )
    expect(Schema.is(State)(fromNone.state)).toBe(true)
    expect(Option.isSome(fromNone.state.optRows)).toBe(true)
    if (Option.isSome(fromNone.state.optRows)) {
      expect(Keyed.isKeyed(fromNone.state.optRows.value)).toBe(true)
      expect(Keyed.toArray(fromNone.state.optRows.value)).toEqual([{ id: 'a', qty: 1 }])
    }

    // From None: duplicate keys -> Evaluation(duplicate-key)
    const dupFromNone = Transition.step(
      SetRows,
      { optRows: Option.none() },
      {
        rows: [
          { id: 'a', qty: 1 },
          { id: 'a', qty: 2 },
        ],
      },
    )
    expect(Result.isFailure(dupFromNone)).toBe(true)
    if (Result.isFailure(dupFromNone)) {
      expect(dupFromNone.failure.why._tag).toBe('Evaluation')
      if (dupFromNone.failure.why._tag === 'Evaluation') {
        expect(dupFromNone.failure.why.refusal.reason).toBe('duplicate-key')
      }
    }

    // From Some(Keyed): duplicate keys -> Evaluation(duplicate-key)
    const dupFromSome = Transition.step(SetRows, fromNone.state, {
      rows: [
        { id: 'a', qty: 1 },
        { id: 'a', qty: 2 },
      ],
    })
    expect(Result.isFailure(dupFromSome)).toBe(true)

    // Structured Key.by inside absent optionalKey(Option(Grid))
    const gridRes = Result.getOrThrow(
      Transition.step(
        SetGrid,
        { optRows: Option.none() },
        { rows: [{ tenant: 't1', sku: 's1', qty: 4 }] },
      ),
    )
    expect(Schema.is(State)(gridRes.state)).toBe(true)
    expect(Option.isSome(gridRes.state.optGrid!)).toBe(true)
    if (gridRes.state.optGrid !== undefined && Option.isSome(gridRes.state.optGrid)) {
      expect(Keyed.isKeyed(gridRes.state.optGrid.value)).toBe(true)
    }

    const dupGrid = Transition.step(
      SetGrid,
      { optRows: Option.none() },
      {
        rows: [
          { tenant: 't1', sku: 's1', qty: 1 },
          { tenant: 't1', sku: 's1', qty: 2 },
        ],
      },
    )
    expect(Result.isFailure(dupGrid)).toBe(true)
  })

  it('rebuilds Sets.of and Keyed inside Option(Struct(...))', () => {
    const Inner = Schema.Struct({
      tags: Sets.of(Schema.String),
      items: Items,
    })
    const Box = Schema.Struct({
      opt: Schema.Option(Inner),
    })
    const State = Schema.Struct({ box: Box })
    const WriteBox = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.set(
          state.box,
          Rec.make(Box, {
            opt: Rec.make(Inner, {
              tags: ['b', 'a', 'b'],
              items: [{ id: '1', qty: 5 }],
            }),
          }),
        ),
      ],
    })
    const res = Result.getOrThrow(Transition.step(WriteBox, { box: { opt: Option.none() } }, {}))
    expect(Schema.is(State)(res.state)).toBe(true)
    expect(Option.isSome(res.state.box.opt)).toBe(true)
    if (Option.isSome(res.state.box.opt)) {
      expect(res.state.box.opt.value.tags).toBeInstanceOf(Set)
      expect([...res.state.box.opt.value.tags].sort()).toEqual(['a', 'b'])
      expect(Keyed.isKeyed(res.state.box.opt.value.items)).toBe(true)
    }
  })

  it('rebuilds Keyed and Sets.of inside Schema.Tuple slots (both indexed and whole)', () => {
    const State = Schema.Struct({
      pair: Schema.Tuple([Schema.NullOr(Items), Schema.Int]),
      rich: Schema.Tuple([Schema.Option(Sets.of(Schema.String)), Items]),
    })
    const SetSlot0 = Transition.make({
      state: State,
      input: Schema.Struct({ rows: Schema.Array(Item) }),
      apply: ({ state, input }) => [Transition.set(state.pair[0], input.rows)],
    })

    const start: typeof State.Type = {
      pair: [null, 0],
      rich: [Option.none(), Keyed.empty(Items)],
    }
    const res = Result.getOrThrow(Transition.step(SetSlot0, start, { rows: [{ id: 'a', qty: 1 }] }))
    expect(Schema.is(State)(res.state)).toBe(true)
    expect(Keyed.isKeyed(res.state.pair[0])).toBe(true)
    expect(Keyed.toArray(res.state.pair[0]!)).toEqual([{ id: 'a', qty: 1 }])

    const SetRichSlot0 = Transition.make({
      state: State,
      input: Schema.Struct({ tags: Schema.Array(Schema.String) }),
      apply: ({ state, input }) => [Transition.set(state.rich[0], input.tags)],
    })
    const resRich = Result.getOrThrow(Transition.step(SetRichSlot0, start, { tags: ['b', 'a'] }))
    expect(Schema.is(State)(resRich.state)).toBe(true)
    expect(Option.isSome(resRich.state.rich[0])).toBe(true)
    if (Option.isSome(resRich.state.rich[0])) {
      expect(resRich.state.rich[0].value).toBeInstanceOf(Set)
      expect([...resRich.state.rich[0].value].sort()).toEqual(['a', 'b'])
    }

    // Whole tuple write through opaque / set
    const SetWholeRich = Transition.opaque({
      name: 'SetWholeRich',
      state: State,
      input: Schema.Struct({}),
      reads: () => [],
      writes: ({ state }) => [state.rich],
      run: state => ({
        ...state,
        rich: [Option.some(new Set(['k'])), Keyed.make(Items, [{ id: 'z', qty: 2 }])] as const,
      }),
    })
    const resWhole = Result.getOrThrow(Transition.step(SetWholeRich, start, {}))
    expect(Schema.is(State)(resWhole.state)).toBe(true)
    expect(Keyed.isKeyed(resWhole.state.rich[1])).toBe(true)
  })

  it('rebuilds Sets.of and nested Arr.keyed inside Arr.keyed rows on append, insert, patch and setAt', () => {
    const Sub = Schema.Struct({ sid: Schema.String, v: Schema.Int })
    const Subs = Arr.keyed(Sub, each => each.sid)
    const Row = Schema.Struct({
      id: Schema.String,
      tags: Sets.of(Schema.String),
      subs: Subs,
    })
    const Rows = Arr.keyed(Row, each => each.id)
    const State = Schema.Struct({ rows: Rows })

    const Append = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.append(state.rows, {
          id: 'r2',
          tags: ['t2', 't1'],
          subs: [{ sid: 's1', v: 1 }],
        }),
      ],
    })
    const Patch = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.patch(state.rows, 'r1', () => ({
          tags: ['b', 'a'],
          subs: [{ sid: 's2', v: 2 }],
        })),
      ],
    })

    const initial: typeof State.Type = {
      rows: Keyed.make(Rows, [{ id: 'r1', tags: new Set(['init']), subs: Keyed.empty(Subs) }]),
    }

    const appended = Result.getOrThrow(Transition.step(Append, initial, {}))
    expect(Schema.is(State)(appended.state)).toBe(true)
    const r2 = Keyed.toArray(appended.state.rows)[1]!
    expect(r2.tags).toBeInstanceOf(Set)
    expect([...r2.tags].sort()).toEqual(['t1', 't2'])
    expect(Keyed.isKeyed(r2.subs)).toBe(true)
    expect(Keyed.toArray(r2.subs)).toEqual([{ sid: 's1', v: 1 }])

    const patched = Result.getOrThrow(Transition.step(Patch, initial, {}))
    expect(Schema.is(State)(patched.state)).toBe(true)
    const r1 = Keyed.toArray(patched.state.rows)[0]!
    expect(r1.tags).toBeInstanceOf(Set)
    expect([...r1.tags].sort()).toEqual(['a', 'b'])
    expect(Keyed.isKeyed(r1.subs)).toBe(true)
    expect(Keyed.toArray(r1.subs)).toEqual([{ sid: 's2', v: 2 }])

    // Duplicate nested key inside patched row is refused
    const BadPatch = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.patch(state.rows, 'r1', () => ({
          subs: [
            { sid: 'dup', v: 1 },
            { sid: 'dup', v: 2 },
          ],
        })),
      ],
    })
    expect(Result.isFailure(Transition.step(BadPatch, initial, {}))).toBe(true)
  })

  it('rebuilds Sets.of and Keyed on shared union fields with differing Schemas', () => {
    const RowA = Schema.Struct({ id: Schema.String, a: Schema.Number })
    const RowsA = Arr.keyed(RowA, each => each.id)
    const RowB = Schema.Struct({ code: Schema.String, b: Schema.String })
    const RowsB = Arr.keyed(RowB, each => each.code)

    const SubA = Schema.Struct({ items: RowsA, a: Schema.Number })
    const SubB = Schema.Struct({ items: RowsB, b: Schema.String })
    const M = Machine.make({
      states: Machine.states({
        A: {
          tags: Sets.of(Schema.String),
          sub: SubA,
        },
        B: {
          tags: Sets.of(Schema.Number),
          sub: SubB,
        },
      }),
      start: ({ state }) =>
        state.A({
          tags: new Set(['init']),
          sub: { items: Keyed.empty(RowsA), a: 0 },
        }),
      transitions: ({ state, from }) => ({
        SetATags: from(state.A).to(state.A, () => ({ tags: ['x', 'y'] })),
        SetASub: from(state.A).to(state.A, () => ({
          sub: Rec.make(SubA, { items: [{ id: '1', a: 10 }], a: 1 }),
        })),
        SetBTags: from(state.B).to(state.B, () => ({ tags: [3, 1] })),
        SetBSub: from(state.B).to(state.B, () => ({
          sub: Rec.make(SubB, { items: [{ code: 'c1', b: 'ok' }], b: 'hi' }),
        })),
      }),
    })

    const sA0 = M.states.A({ tags: new Set(['init']), sub: { items: Keyed.empty(RowsA), a: 0 } })
    const aTags = Result.getOrThrow(Machine.dispatch(M, sA0, { _tag: 'SetATags', input: {} }))
    expect(Schema.is(M.stateSchema)(aTags.state)).toBe(true)
    if (aTags.state._tag !== 'A') return
    expect(aTags.state.tags).toBeInstanceOf(Set)
    expect([...aTags.state.tags].sort()).toEqual(['x', 'y'])

    const aSub = Result.getOrThrow(Machine.dispatch(M, sA0, { _tag: 'SetASub', input: {} }))
    expect(Schema.is(M.stateSchema)(aSub.state)).toBe(true)
    if (aSub.state._tag !== 'A') return
    expect(Keyed.isKeyed(aSub.state.sub.items)).toBe(true)
    expect(Keyed.toArray(aSub.state.sub.items)).toEqual([{ id: '1', a: 10 }])

    const sB0 = M.states.B({ tags: new Set([0]), sub: { items: Keyed.empty(RowsB), b: '' } })
    const bTags = Result.getOrThrow(Machine.dispatch(M, sB0, { _tag: 'SetBTags', input: {} }))
    expect(Schema.is(M.stateSchema)(bTags.state)).toBe(true)
    if (bTags.state._tag !== 'B') return
    expect(bTags.state.tags).toBeInstanceOf(Set)
    expect([...bTags.state.tags].sort()).toEqual([1, 3])

    const bSub = Result.getOrThrow(Machine.dispatch(M, sB0, { _tag: 'SetBSub', input: {} }))
    expect(Schema.is(M.stateSchema)(bSub.state)).toBe(true)
    if (bSub.state._tag !== 'B') return
    expect(Keyed.isKeyed(bSub.state.sub.items)).toBe(true)
    expect(bSub.state.sub.items.keyField).toBe('code')
    expect(Keyed.toArray(bSub.state.sub.items)).toEqual([{ code: 'c1', b: 'ok' }])
  })

  it('holds both sibling fields when the same Schema is reused in multiple fields', () => {
    const State = Schema.Struct({ left: Items, right: Items })
    const WriteBoth = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.replace(state, State, {
          left: [{ id: 'l1', qty: 1 }],
          right: [{ id: 'r1', qty: 2 }],
        }),
      ],
    })
    const res = Result.getOrThrow(
      Transition.step(WriteBoth, { left: Keyed.empty(Items), right: Keyed.empty(Items) }, {}),
    )
    expect(Schema.is(State)(res.state)).toBe(true)
    expect(Keyed.isKeyed(res.state.left)).toBe(true)
    expect(Keyed.isKeyed(res.state.right)).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// Core H4 (Row 175 point 3): Transition.lift, Machine.compose, Machine.attach
// keep variant checks & write holds over Path.of, Path.make, and Path.from
// ---------------------------------------------------------------------------
describe('Core H4 (row 175.3): lift, compose and attach keep variant checks and write holds over Path.of, Path.make and Path.from', () => {
  const Idle = Schema.TaggedStruct('Idle', {})
  const Active = Schema.TaggedStruct('Active', {
    rows: Items,
    tags: Sets.of(Schema.String),
    label: Schema.String,
    opt: Schema.optionalKey(Schema.Option(Schema.Int)),
  })
  const ChildUnion = Schema.Union([Idle, Active])
  const OuterState = Schema.Struct({
    title: Schema.String,
    sub: Schema.NullOr(ChildUnion),
  })
  type Outer = typeof OuterState.Type
  type Child = typeof ChildUnion.Type

  const Enter = Transition.make({
    state: ChildUnion,
    input: Schema.Struct({ label: Schema.String }),
    apply: ({ state, input }) => [
      Transition.replace(state, Active, {
        rows: [{ id: 'a', qty: 1 }],
        tags: ['t2', 't1'],
        label: input.label,
      }),
    ],
  })

  // Deliberately targets a variant-only field to test runtime variant enforcement
  const WriteLabel = Transition.make({
    state: ChildUnion,
    input: Schema.Struct({ label: Schema.String }),
    apply: ({ input }) => [
      { _tag: 'WriteEquation' as const, target: ['label'], value: input.label },
    ],
  })

  const WriteTag = Transition.make({
    state: ChildUnion,
    input: Schema.Struct({ tag: Schema.String }),
    apply: ({ input }) => [{ _tag: 'WriteEquation' as const, target: ['_tag'], value: input.tag }],
  })

  const WriteOpt = Transition.make({
    state: ChildUnion,
    input: Schema.Struct({ v: Schema.Int }),
    apply: ({ input }) => [{ _tag: 'WriteEquation' as const, target: ['opt'], value: input.v }],
  })

  const ChildMachine = Machine.make({
    state: ChildUnion,
    start: { _tag: 'Idle' },
    transitions: { Enter, WriteLabel, WriteTag, WriteOpt },
  })

  const pathBuilders = [
    ['Path.from', () => Path.from(OuterState).sub],
    ['Path.of', () => Path.of<Outer>().sub],
    ['Path.make', () => Path.make<Outer, Path.Read<Child | null>>(['sub'])],
  ] as const

  it.each(pathBuilders)(
    'standalone Transition.lift over %s preserves holds and variant checks',
    (_name, makePath) => {
      const p = makePath()
      const liftedEnter = Transition.lift(p, Enter)
      const liftedLabel = Transition.lift(p, WriteLabel)
      const liftedTag = Transition.lift(p, WriteTag)
      const liftedOpt = Transition.lift(p, WriteOpt)

      const idleOuter: Outer = { title: 'hi', sub: { _tag: 'Idle' } }
      const entered = Result.getOrThrow(Transition.step(liftedEnter, idleOuter, { label: 'go' }))
      expect(Schema.is(OuterState)(entered.state)).toBe(true)
      expect(entered.state.sub?._tag).toBe('Active')
      if (entered.state.sub?._tag !== 'Active') return
      expect(Keyed.isKeyed(entered.state.sub.rows)).toBe(true)
      expect(entered.state.sub.tags).toBeInstanceOf(Set)
      expect([...entered.state.sub.tags].sort()).toEqual(['t1', 't2'])

      // Variant field check refuses on Idle
      const badLabel = Transition.step(liftedLabel, idleOuter, { label: 'oops' })
      expect(Result.isFailure(badLabel)).toBe(true)
      if (Result.isFailure(badLabel)) expect(badLabel.failure.why._tag).toBe('Unwritable')

      // Variant tag write refuses changing Idle -> Active (naming "sub"), and allows no-op tag write Idle -> Idle
      const badTag = Transition.step(liftedTag, idleOuter, { tag: 'Active' })
      expect(Result.isFailure(badTag)).toBe(true)
      if (Result.isFailure(badTag)) {
        expect(badTag.failure.why._tag).toBe('Unwritable')
        if (badTag.failure.why._tag === 'Unwritable') {
          expect(badTag.failure.why.detail).toContain('"sub"')
        }
      }
      const noopTag = Result.getOrThrow(Transition.step(liftedTag, idleOuter, { tag: 'Idle' }))
      expect(noopTag.state).toBe(idleOuter)

      // Absent optionalKey(Option) inside Active wraps in Option.some
      const withOpt = Result.getOrThrow(Transition.step(liftedOpt, entered.state, { v: 42 }))
      expect(Schema.is(OuterState)(withOpt.state)).toBe(true)
      if (withOpt.state.sub?._tag !== 'Active') return
      expect(withOpt.state.sub.opt).toEqual(Option.some(42))
    },
  )

  it('a write of the whole state holds each part of a plain record as the state Schema does', () => {
    const State = Schema.Struct({ rows: Items, tags: Sets.of(Schema.String) })
    const Load = Transition.make({
      state: State,
      input: Schema.Struct({
        next: Schema.Struct({ rows: Schema.Array(Item), tags: Schema.Array(Schema.String) }),
      }),
      // An equation as a loaded definition holds it: `set` types each part as the state holds it.
      apply: ({ input }) => [{ _tag: 'WriteEquation' as const, target: [], value: input.next }],
    })
    const { state } = Result.getOrThrow(
      Transition.step(
        Load,
        { rows: Keyed.empty(Items), tags: new Set<string>() },
        { next: { rows: [{ id: 'a', qty: 1 }], tags: ['x'] } },
      ),
    )
    expect(Keyed.isKeyed(state.rows)).toBe(true)
    expect(state.tags).toEqual(new Set(['x']))
  })

  it('a lifted write of a field each variant holds its own way is held by the variant at the lifted place', () => {
    const Stored = Schema.TaggedStruct('Stored', {
      v: Schema.NullOr(Schema.Option(Schema.Int)),
    })
    const Plain = Schema.TaggedStruct('Plain', { v: Schema.Int })
    const Either = Schema.Union([Stored, Plain])
    const SetV = Transition.make({
      state: Either,
      input: Schema.Struct({ v: Schema.Int }),
      apply: ({ state, input }) => [Transition.set(state.v, input.v)],
    })
    type Holder = { readonly sub: typeof Either.Type }
    // A path with no Schema: the lifted write has the child's plan alone, moved under `sub`.
    const lifted = Transition.lift(Path.make<Holder, typeof Either.Type>(['sub']), SetV)
    // A held `null` says nothing of the Option a value goes into: only the variant's plan does.
    const stored: Holder = { sub: { _tag: 'Stored', v: null } }
    const plain: Holder = { sub: { _tag: 'Plain', v: 1 } }
    expect(Result.getOrThrow(Transition.step(lifted, stored, { v: 5 })).state.sub.v).toEqual(
      Option.some(5),
    )
    expect(Result.getOrThrow(Transition.step(lifted, plain, { v: 5 })).state.sub.v).toBe(5)
  })

  it.each(pathBuilders)(
    'Machine.compose with Machine.lift over %s preserves holds, variant checks, and stateSchema',
    (_name, makePath) => {
      const composed = Machine.compose({
        state: OuterState,
        transitions: {},
        children: { Sub: Machine.lift(makePath(), ChildMachine) },
      })

      // Every composed arm has outer stateSchema attached
      expect(Option.isSome(composed.transitions.SubEnter.stateSchema)).toBe(true)
      expect(Option.isSome(composed.transitions.SubWriteLabel.stateSchema)).toBe(true)

      const idleOuter: Outer = { title: 'hi', sub: { _tag: 'Idle' } }
      const entered = Result.getOrThrow(
        Machine.dispatch(composed, idleOuter, { _tag: 'SubEnter', input: { label: 'go' } }),
      )
      expect(Schema.is(OuterState)(entered.state)).toBe(true)
      if (entered.state.sub?._tag !== 'Active') return
      expect(Keyed.isKeyed(entered.state.sub.rows)).toBe(true)
      expect(entered.state.sub.tags).toBeInstanceOf(Set)

      const badLabel = Machine.dispatch(composed, idleOuter, {
        _tag: 'SubWriteLabel',
        input: { label: 'oops' },
      })
      expect(Result.isFailure(badLabel)).toBe(true)
      if (Result.isFailure(badLabel)) expect(badLabel.failure.why._tag).toBe('Unwritable')

      const badTag = Machine.dispatch(composed, idleOuter, {
        _tag: 'SubWriteTag',
        input: { tag: 'Active' },
      })
      expect(Result.isFailure(badTag)).toBe(true)
      if (Result.isFailure(badTag)) expect(badTag.failure.why._tag).toBe('Unwritable')
    },
  )

  it.each(pathBuilders)(
    'Machine.attach with Machine.lift over %s preserves holds and variant checks',
    (_name, makePath) => {
      const Base = Machine.make({
        state: OuterState,
        transitions: {},
      })
      const attached = Machine.attach(Base, 'Sub', Machine.lift(makePath(), ChildMachine))
      const idleOuter: Outer = { title: 'hi', sub: { _tag: 'Idle' } }

      const entered = Result.getOrThrow(
        Machine.dispatch(attached, idleOuter, { _tag: 'SubEnter', input: { label: 'go' } }),
      )
      expect(Schema.is(OuterState)(entered.state)).toBe(true)
      if (entered.state.sub?._tag !== 'Active') return
      expect(Keyed.isKeyed(entered.state.sub.rows)).toBe(true)
      expect(entered.state.sub.tags).toBeInstanceOf(Set)

      const badLabel = Machine.dispatch(attached, idleOuter, {
        _tag: 'SubWriteLabel',
        input: { label: 'oops' },
      })
      expect(Result.isFailure(badLabel)).toBe(true)
      if (Result.isFailure(badLabel)) expect(badLabel.failure.why._tag).toBe('Unwritable')
    },
  )

  it('preserves shifted ByVariant holds when standalone Transition.lift uses Path.of', () => {
    const VariantA = Schema.TaggedStruct('A', { tags: Sets.of(Schema.String) })
    const VariantB = Schema.TaggedStruct('B', { tags: Sets.of(Schema.Number) })
    const SharedUnion = Schema.Union([VariantA, VariantB])
    const WrapState = Schema.Struct({ child: SharedUnion })
    type Wrap = typeof WrapState.Type

    const SetTags = Transition.make({
      state: SharedUnion,
      input: Schema.Struct({}),
      when: ({ state }) => Eq.is(state._tag, 'A'),
      apply: () => [
        { _tag: 'WriteEquation' as const, target: ['tags'], value: Expr.lit(['b', 'a']) },
      ],
    })
    const lifted = Transition.lift(Path.of<Wrap>().child, SetTags)
    const res = Result.getOrThrow(
      Transition.step(lifted, { child: { _tag: 'A', tags: new Set(['init']) } }, {}),
    )
    expect(Schema.is(WrapState)(res.state)).toBe(true)
    if (res.state.child._tag !== 'A') return
    expect(res.state.child.tags).toBeInstanceOf(Set)
    expect([...res.state.child.tags].sort()).toEqual(['a', 'b'])
  })

  it('keeps the outer Option when Path.make points at the logical keyed list', () => {
    const State = Schema.Struct({ items: Schema.Option(Items) })
    const WriteItems = Transition.make({
      state: Items,
      input: Schema.Struct({ rows: Schema.Array(Item) }),
      apply: ({ state, input }) => [Transition.set(state, input.rows)],
    })
    const placed = Transition.lift(
      Path.make<typeof State.Type, typeof Items.Type>(['items']),
      WriteItems,
    )
    const input = { rows: [{ id: 'a', qty: 3 }] }
    const direct = Result.getOrThrow(Transition.step(WriteItems, Keyed.empty(Items), input)).state
    const next = Result.getOrThrow(
      Transition.step(placed, { items: Option.some(Keyed.empty(Items)) }, input),
    ).state
    expect(Schema.is(State)(next)).toBe(true)
    expect(Keyed.toArray(Option.getOrThrow(next.items))).toEqual(Keyed.toArray(direct))
  })
})

// ---------------------------------------------------------------------------
// Seeded property test over generated Schemas, writes at every depth,
// and placements (direct, lift via Path.of/Path.make/Path.from, compose,
// attach, states, each)
// ---------------------------------------------------------------------------
describe('seeded property: generated Schemas and writes keep Schema.is, every held form, and placement parity', () => {
  const mulberry32 = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  type Rng = () => number
  const pick = <A>(rng: Rng, xs: ReadonlyArray<A>): A => xs[Math.floor(rng() * xs.length)]!
  const int = (rng: Rng, min: number, max: number): number =>
    min + Math.floor(rng() * (max - min + 1))

  const SubRow = Schema.Struct({ sid: Schema.String, n: Schema.Int })
  const SubRows = Arr.keyed(SubRow, each => each.sid)
  const RichRow = Schema.Struct({
    id: Schema.String,
    qty: Schema.Int,
    tags: Sets.of(Schema.String),
    subs: SubRows,
    opt: Schema.optionalKey(Schema.Option(Schema.Int)),
  })
  const RichRows = Arr.keyed(RichRow, each => each.id)

  const RichInner = Schema.Struct({
    tags: Sets.of(Schema.String),
    items: Items,
    opt: Schema.optionalKey(Schema.Option(Schema.Int)),
  })

  const UnionA = Schema.TaggedStruct('A', {
    shared: Sets.of(Schema.String),
    opt: Schema.optionalKey(Schema.Option(Schema.Int)),
    items: Items,
  })
  const UnionB = Schema.TaggedStruct('B', {
    shared: Sets.of(Schema.Number),
    opt: Schema.Int,
    items: Grid,
  })
  const SharedUnion = Schema.Union([UnionA, UnionB])

  const FullState = Schema.Struct({
    optScalar: Schema.optionalKey(Schema.Option(Schema.Int)),
    optKeyed: Schema.Option(Items),
    optGrid: Schema.optionalKey(Schema.Option(Grid)),
    optStruct: Schema.Option(RichInner),
    pair: Schema.Tuple([Schema.NullOr(Items), Schema.Option(Sets.of(Schema.String))]),
    richRows: RichRows,
    groups: Schema.Array(Schema.Struct({ rows: Items, tags: Sets.of(Schema.String) })),
    union: SharedUnion,
  })
  type Full = typeof FullState.Type

  const OuterWrap = Schema.Struct({
    label: Schema.String,
    inner: Schema.NullOr(FullState),
  })
  type OuterW = typeof OuterWrap.Type

  const checkHeldInvariants = (state: Full, label: string): void => {
    expect(Schema.is(FullState)(state), `${label}: Schema.is`).toBe(true)
    if (Object.hasOwn(state, 'optScalar')) {
      expect(Option.isOption(state.optScalar), `${label}: optScalar is Option`).toBe(true)
    }
    expect(Option.isOption(state.optKeyed), `${label}: optKeyed is Option`).toBe(true)
    if (Option.isSome(state.optKeyed)) {
      expect(Keyed.isKeyed(state.optKeyed.value), `${label}: optKeyed inner is Keyed`).toBe(true)
    }
    if (Object.hasOwn(state, 'optGrid')) {
      expect(Option.isOption(state.optGrid), `${label}: optGrid is Option`).toBe(true)
      if (state.optGrid !== undefined && Option.isSome(state.optGrid)) {
        expect(Keyed.isKeyed(state.optGrid.value), `${label}: optGrid inner is Keyed`).toBe(true)
      }
    }
    expect(Option.isOption(state.optStruct), `${label}: optStruct is Option`).toBe(true)
    if (Option.isSome(state.optStruct)) {
      expect(state.optStruct.value.tags, `${label}: optStruct.tags is Set`).toBeInstanceOf(Set)
      expect(Keyed.isKeyed(state.optStruct.value.items), `${label}: optStruct.items is Keyed`).toBe(
        true,
      )
      if (Object.hasOwn(state.optStruct.value, 'opt')) {
        expect(
          Option.isOption(state.optStruct.value.opt),
          `${label}: optStruct.opt is Option`,
        ).toBe(true)
      }
    }
    if (state.pair[0] !== null) {
      expect(Keyed.isKeyed(state.pair[0]), `${label}: pair[0] is Keyed`).toBe(true)
    }
    expect(Option.isOption(state.pair[1]), `${label}: pair[1] is Option`).toBe(true)
    if (Option.isSome(state.pair[1])) {
      expect(state.pair[1].value, `${label}: pair[1] inner is Set`).toBeInstanceOf(Set)
    }
    expect(Keyed.isKeyed(state.richRows), `${label}: richRows is Keyed`).toBe(true)
    for (const row of Keyed.toArray(state.richRows)) {
      expect(row.tags, `${label}: richRows[].tags is Set`).toBeInstanceOf(Set)
      expect(Keyed.isKeyed(row.subs), `${label}: richRows[].subs is Keyed`).toBe(true)
      if (Object.hasOwn(row, 'opt')) {
        expect(Option.isOption(row.opt), `${label}: richRows[].opt is Option`).toBe(true)
      }
    }
    for (const group of state.groups) {
      expect(Keyed.isKeyed(group.rows), `${label}: groups[].rows is Keyed`).toBe(true)
      expect(group.tags, `${label}: groups[].tags is Set`).toBeInstanceOf(Set)
    }
    expect(state.union.shared, `${label}: union.shared is Set`).toBeInstanceOf(Set)
    expect(Keyed.isKeyed(state.union.items), `${label}: union.items is Keyed`).toBe(true)
    if (state.union._tag === 'A' && Object.hasOwn(state.union, 'opt')) {
      expect(Option.isOption(state.union.opt), `${label}: union(A).opt is Option`).toBe(true)
    }
  }

  const normalize = (value: unknown): unknown => {
    if (Option.isOption(value)) {
      return Option.match(value, {
        onNone: () => ({ $opt: 'None' }),
        onSome: inner => ({ $opt: 'Some', value: normalize(inner) }),
      })
    }
    if (Keyed.isKeyed(value)) {
      return { $keyed: value.keyField, rows: Keyed.toArray(value).map(normalize) }
    }
    if (value instanceof Set) {
      return { $set: [...value].map(normalize).sort() }
    }
    if (Array.isArray(value)) return value.map(normalize)
    if (value !== null && typeof value === 'object') {
      return Object.fromEntries(
        Object.entries(value)
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([k, v]) => [k, normalize(v)]),
      )
    }
    return value
  }

  it('rebuilds 32 generated Schema shapes through 128 direct and placed writes', () => {
    const rng = mulberry32(174175)
    for (let trial = 0; trial < 32; trial++) {
      const items = [{ id: `row-${trial}`, qty: int(rng, 1, 20) }]
      const tags = [`tag-${int(rng, 0, 12)}`]
      let schema: Schema.Top = Schema.Struct({ items: Items, tags: Sets.of(Schema.String) })
      let value: unknown = { items, tags }
      let expected: unknown = { items: Keyed.make(Items, items), tags: new Set(tags) }

      for (let depth = 0; depth < 1 + (trial % 5); depth++) {
        switch (int(rng, 0, 2)) {
          case 0:
            schema = Schema.Struct({ nested: Schema.optionalKey(Schema.Option(schema)) })
            value = { nested: value }
            expected = { nested: Option.some(expected) }
            break
          case 1:
            schema = Schema.Array(schema)
            value = [value]
            expected = [expected]
            break
          case 2:
            schema = Schema.Tuple([Schema.String, schema])
            value = ['slot', value]
            expected = ['slot', expected]
            break
        }
      }

      const State = Schema.Struct({ held: Schema.NullOr(schema) })
      const Outer = Schema.Struct({ child: State })
      const Write = Transition.make({
        state: State,
        input: Schema.Struct({ value: Schema.Unknown }),
        apply: ({ state, input }) => [Transition.set(state.held, input.value)],
      })
      const direct = Result.getOrThrow(Transition.step(Write, { held: null }, { value })).state
      expect(Schema.is(State)(direct), `shape ${trial}`).toBe(true)
      expect(normalize(direct.held), `shape ${trial}`).toEqual(normalize(expected))

      for (const path of [
        Path.from(Outer).child,
        Path.of<typeof Outer.Type>().child,
        Path.make<typeof Outer.Type, typeof State.Type>(['child']),
      ]) {
        const result = Result.getOrThrow(
          Transition.step(Transition.lift(path, Write), { child: { held: null } }, { value }),
        ).state
        expect(Schema.is(Outer)(result), `placed shape ${trial}`).toBe(true)
        expect(normalize(result.child), `placed shape ${trial}`).toEqual(normalize(direct))
      }
    }
  })

  it('keeps held forms across 480 seeded steps at whole and nested write targets', () => {
    const rng = mulberry32(20261206)

    const SetOptScalar = Transition.make({
      state: FullState,
      input: Schema.Struct({ v: Schema.NullOr(Schema.Int) }),
      apply: ({ state, input }) => [Transition.set(state.optScalar, input.v)],
    })
    const SetOptKeyed = Transition.make({
      state: FullState,
      input: Schema.Struct({ rows: Schema.NullOr(Schema.Array(Item)) }),
      apply: ({ state, input }) => [Transition.set(state.optKeyed, input.rows)],
    })
    const SetOptGrid = Transition.make({
      state: FullState,
      input: Schema.Struct({ rows: Schema.NullOr(Schema.Array(GridRow)) }),
      apply: ({ state, input }) => [Transition.set(state.optGrid, input.rows)],
    })
    const SetOptStruct = Transition.make({
      state: FullState,
      input: Schema.Struct({
        present: Schema.Boolean,
        tags: Schema.Array(Schema.String),
        items: Schema.Array(Item),
        opt: Schema.NullOr(Schema.Int),
      }),
      apply: ({ state, input }) => [
        Transition.set(
          state.optStruct,
          Expr.when(input.present, {
            then: Rec.make(RichInner, {
              tags: input.tags,
              items: input.items,
              opt: input.opt,
            }),
            else: null,
          }),
        ),
      ],
    })
    const SetPair0 = Transition.make({
      state: FullState,
      input: Schema.Struct({ rows: Schema.NullOr(Schema.Array(Item)) }),
      apply: ({ state, input }) => [Transition.set(state.pair[0], input.rows)],
    })
    const SetPair1 = Transition.make({
      state: FullState,
      input: Schema.Struct({ tags: Schema.NullOr(Schema.Array(Schema.String)) }),
      apply: ({ state, input }) => [Transition.set(state.pair[1], input.tags)],
    })
    const AppendRichRow = Transition.make({
      state: FullState,
      input: Schema.Struct({
        id: Schema.String,
        qty: Schema.Int,
        tags: Schema.Array(Schema.String),
        subs: Schema.Array(SubRow),
        opt: Schema.NullOr(Schema.Int),
      }),
      apply: ({ state, input }) => [
        Transition.insert(state.richRows, {
          id: input.id,
          qty: input.qty,
          tags: input.tags,
          subs: input.subs,
          opt: input.opt,
        }),
      ],
    })
    const PatchRichRow = Transition.make({
      state: FullState,
      input: Schema.Struct({
        id: Schema.String,
        tags: Schema.Array(Schema.String),
        subs: Schema.Array(SubRow),
        opt: Schema.NullOr(Schema.Int),
      }),
      apply: ({ state, input }) => [
        Transition.patch(state.richRows, input.id, () => ({
          tags: input.tags,
          subs: input.subs,
          opt: input.opt,
        })),
      ],
    })
    const SetGroups = Transition.make({
      state: FullState,
      input: Schema.Struct({
        rows: Schema.Array(Item),
        tags: Schema.Array(Schema.String),
      }),
      apply: ({ state, input }) => [
        Transition.append(state.groups, {
          rows: input.rows,
          tags: input.tags,
        }),
      ],
    })
    const SwitchUnion = Transition.make({
      state: FullState,
      input: Schema.Struct({
        toA: Schema.Boolean,
        tagsA: Schema.Array(Schema.String),
        tagsB: Schema.Array(Schema.Number),
        itemsA: Schema.Array(Item),
        itemsB: Schema.Array(GridRow),
      }),
      apply: ({ state, input }) => [
        Transition.set(
          state.union,
          Expr.when(input.toA, {
            then: Rec.make(UnionA, { shared: input.tagsA, items: input.itemsA }),
            else: Rec.make(UnionB, { shared: input.tagsB, opt: 7, items: input.itemsB }),
          }),
        ),
      ],
    })
    const SetUnionAShared = Transition.make({
      state: FullState,
      input: Schema.Struct({ tags: Schema.Array(Schema.String) }),
      when: ({ state }) => Eq.is(state.union._tag, 'A'),
      apply: ({ input }) => [
        { _tag: 'WriteEquation' as const, target: ['union', 'shared'], value: input.tags },
      ],
    })
    const SetUnionAOpt = Transition.make({
      state: FullState,
      input: Schema.Struct({ v: Schema.NullOr(Schema.Int) }),
      when: ({ state }) => Eq.is(state.union._tag, 'A'),
      apply: ({ input }) => [
        { _tag: 'WriteEquation' as const, target: ['union', 'opt'], value: input.v },
      ],
    })

    const FullMachine = Machine.make({
      state: FullState,
      start: {
        optKeyed: Option.none(),
        optStruct: Option.none(),
        pair: [null, Option.none()],
        richRows: Keyed.make(RichRows, [
          { id: 'r1', qty: 1, tags: new Set(['a']), subs: Keyed.empty(SubRows) },
        ]),
        groups: [],
        union: { _tag: 'A', shared: new Set(['s1']), items: Keyed.empty(Items) },
      },
      transitions: {
        SetOptScalar,
        SetOptKeyed,
        SetOptGrid,
        SetOptStruct,
        SetPair0,
        SetPair1,
        AppendRichRow,
        PatchRichRow,
        SetGroups,
        SwitchUnion,
        SetUnionAShared,
        SetUnionAOpt,
      },
    })

    const composedFrom = Machine.compose({
      state: OuterWrap,
      transitions: {},
      children: { C: Machine.lift(Path.from(OuterWrap).inner, FullMachine) },
    })
    const composedOf = Machine.compose({
      state: OuterWrap,
      transitions: {},
      children: { C: Machine.lift(Path.of<OuterW>().inner, FullMachine) },
    })
    const attachedMake = Machine.attach(
      Machine.make({ state: OuterWrap, transitions: {} }),
      'C',
      Machine.lift(Path.make<OuterW, Full | null>(['inner']), FullMachine),
    )
    const statesParent = Machine.make({
      states: Machine.states({
        Off: {},
        On: { inner: FullMachine },
      }),
      start: ({ state }) => state.Off(),
      transitions: ({ state, from }) => ({
        Enter: from(state.Off).to(state.On),
      }),
    })

    // Enter statesParent once and confirm start state matches FullMachine.start
    const enteredStates = Result.getOrThrow(
      Machine.dispatch(statesParent, statesParent.states.Off(), { _tag: 'Enter', input: {} }),
    )
    expect(Schema.is(statesParent.stateSchema)(enteredStates.state)).toBe(true)
    if (enteredStates.state._tag !== 'On') return
    checkHeldInvariants(enteredStates.state.inner, 'statesParent enter')

    const genItems = (): ReadonlyArray<typeof Item.Type> => {
      const len = int(rng, 0, 3)
      const ids = ['i1', 'i2', 'i3']
      const out: Array<typeof Item.Type> = []
      for (let i = 0; i < len; i++) {
        // Occasionally inject duplicate key to verify refusal parity
        const id = rng() < 0.15 && out.length > 0 ? out[0]!.id : ids[i]!
        out.push({ id, qty: int(rng, 0, 9) })
      }
      return out
    }
    const genGrid = (): ReadonlyArray<typeof GridRow.Type> => {
      const len = int(rng, 0, 2)
      const pairs = [
        ['t1', 's1'],
        ['t1', 's2'],
      ] as const
      const out: Array<typeof GridRow.Type> = []
      for (let i = 0; i < len; i++) {
        const pair = rng() < 0.15 && out.length > 0 ? [out[0]!.tenant, out[0]!.sku] : pairs[i]!
        out.push({ tenant: pair[0]!, sku: pair[1]!, qty: int(rng, 0, 9) })
      }
      return out
    }
    const genStrs = (): ReadonlyArray<string> => {
      const pool = ['a', 'b', 'c', 'd']
      return Array.from({ length: int(rng, 0, 3) }, () => pick(rng, pool))
    }
    const genNums = (): ReadonlyArray<number> =>
      Array.from({ length: int(rng, 0, 3) }, () => int(rng, 0, 4))
    const genSubs = (): ReadonlyArray<typeof SubRow.Type> => {
      const len = int(rng, 0, 2)
      const sids = ['s1', 's2']
      const out: Array<typeof SubRow.Type> = []
      for (let i = 0; i < len; i++) {
        const sid = rng() < 0.12 && out.length > 0 ? out[0]!.sid : sids[i]!
        out.push({ sid, n: int(rng, 0, 9) })
      }
      return out
    }

    const tags = [
      'SetOptScalar',
      'SetOptKeyed',
      'SetOptGrid',
      'SetOptStruct',
      'SetPair0',
      'SetPair1',
      'AppendRichRow',
      'PatchRichRow',
      'SetGroups',
      'SwitchUnion',
      'SetUnionAShared',
      'SetUnionAOpt',
    ] as const

    const genStep = (): {
      readonly tag: string
      readonly direct: () => Result.Result<Transition.StepResult<Full, never>, Transition.Refused>
      readonly byFrom: (
        outer: OuterW,
      ) => Result.Result<Transition.StepResult<OuterW, never>, Transition.Refused>
      readonly byOf: (
        outer: OuterW,
      ) => Result.Result<Transition.StepResult<OuterW, never>, Transition.Refused>
      readonly byAttach: (
        outer: OuterW,
      ) => Result.Result<Transition.StepResult<OuterW, never>, Transition.Refused>
    } => {
      type PlacedMachine = Machine.Machine<OuterW, typeof composedFrom.transitions>
      const dispatch = (
        tag: (typeof tags)[number],
        runDirect: () => Result.Result<Transition.StepResult<Full, never>, Transition.Refused>,
        runPlaced: (
          m: PlacedMachine,
          outer: OuterW,
        ) => Result.Result<Transition.StepResult<OuterW, never>, Transition.Refused>,
      ) => ({
        tag,
        direct: runDirect,
        byFrom: (outer: OuterW) => runPlaced(composedFrom, outer),
        byOf: (outer: OuterW) => runPlaced(composedOf, outer),
        byAttach: (outer: OuterW) => runPlaced(attachedMake, outer),
      })
      const tag = pick(rng, tags)
      switch (tag) {
        case 'SetOptScalar': {
          const input = { v: rng() < 0.35 ? null : int(rng, 0, 20) }
          return dispatch(
            tag,
            () => Machine.dispatch(FullMachine, current, { _tag: 'SetOptScalar', input }),
            (m, outer) => Machine.dispatch(m, outer, { _tag: 'CSetOptScalar', input }),
          )
        }
        case 'SetOptKeyed': {
          const input = { rows: rng() < 0.25 ? null : genItems() }
          return dispatch(
            tag,
            () => Machine.dispatch(FullMachine, current, { _tag: 'SetOptKeyed', input }),
            (m, outer) => Machine.dispatch(m, outer, { _tag: 'CSetOptKeyed', input }),
          )
        }
        case 'SetOptGrid': {
          const input = { rows: rng() < 0.25 ? null : genGrid() }
          return dispatch(
            tag,
            () => Machine.dispatch(FullMachine, current, { _tag: 'SetOptGrid', input }),
            (m, outer) => Machine.dispatch(m, outer, { _tag: 'CSetOptGrid', input }),
          )
        }
        case 'SetOptStruct': {
          const input = {
            present: rng() < 0.75,
            tags: genStrs(),
            items: genItems(),
            opt: rng() < 0.4 ? null : int(rng, 0, 10),
          }
          return dispatch(
            tag,
            () => Machine.dispatch(FullMachine, current, { _tag: 'SetOptStruct', input }),
            (m, outer) => Machine.dispatch(m, outer, { _tag: 'CSetOptStruct', input }),
          )
        }
        case 'SetPair0': {
          const input = { rows: rng() < 0.25 ? null : genItems() }
          return dispatch(
            tag,
            () => Machine.dispatch(FullMachine, current, { _tag: 'SetPair0', input }),
            (m, outer) => Machine.dispatch(m, outer, { _tag: 'CSetPair0', input }),
          )
        }
        case 'SetPair1': {
          const input = { tags: rng() < 0.25 ? null : genStrs() }
          return dispatch(
            tag,
            () => Machine.dispatch(FullMachine, current, { _tag: 'SetPair1', input }),
            (m, outer) => Machine.dispatch(m, outer, { _tag: 'CSetPair1', input }),
          )
        }
        case 'AppendRichRow': {
          const input = {
            id: pick(rng, ['r1', 'r2', 'r3']),
            qty: int(rng, 0, 9),
            tags: genStrs(),
            subs: genSubs(),
            opt: rng() < 0.4 ? null : int(rng, 0, 9),
          }
          return dispatch(
            tag,
            () => Machine.dispatch(FullMachine, current, { _tag: 'AppendRichRow', input }),
            (m, outer) => Machine.dispatch(m, outer, { _tag: 'CAppendRichRow', input }),
          )
        }
        case 'PatchRichRow': {
          const input = {
            id: pick(rng, ['r1', 'r2', 'r3']),
            tags: genStrs(),
            subs: genSubs(),
            opt: rng() < 0.4 ? null : int(rng, 0, 9),
          }
          return dispatch(
            tag,
            () => Machine.dispatch(FullMachine, current, { _tag: 'PatchRichRow', input }),
            (m, outer) => Machine.dispatch(m, outer, { _tag: 'CPatchRichRow', input }),
          )
        }
        case 'SetGroups': {
          const input = { rows: genItems(), tags: genStrs() }
          return dispatch(
            tag,
            () => Machine.dispatch(FullMachine, current, { _tag: 'SetGroups', input }),
            (m, outer) => Machine.dispatch(m, outer, { _tag: 'CSetGroups', input }),
          )
        }
        case 'SwitchUnion': {
          const input = {
            toA: rng() < 0.6,
            tagsA: genStrs(),
            tagsB: genNums(),
            itemsA: genItems(),
            itemsB: genGrid(),
          }
          return dispatch(
            tag,
            () => Machine.dispatch(FullMachine, current, { _tag: 'SwitchUnion', input }),
            (m, outer) => Machine.dispatch(m, outer, { _tag: 'CSwitchUnion', input }),
          )
        }
        case 'SetUnionAShared': {
          const input = { tags: genStrs() }
          return dispatch(
            tag,
            () => Machine.dispatch(FullMachine, current, { _tag: 'SetUnionAShared', input }),
            (m, outer) => Machine.dispatch(m, outer, { _tag: 'CSetUnionAShared', input }),
          )
        }
        case 'SetUnionAOpt': {
          const input = { v: rng() < 0.35 ? null : int(rng, 0, 20) }
          return dispatch(
            tag,
            () => Machine.dispatch(FullMachine, current, { _tag: 'SetUnionAOpt', input }),
            (m, outer) => Machine.dispatch(m, outer, { _tag: 'CSetUnionAOpt', input }),
          )
        }
      }
    }

    let current: Full = Option.getOrThrow(FullMachine.start)
    let cases = 0
    for (let stepIdx = 0; stepIdx < 120; stepIdx++) {
      const step = genStep()
      const outer: OuterW = { label: 'w', inner: current }

      const direct = step.direct()
      const byFrom = step.byFrom(outer)
      const byOf = step.byOf(outer)
      const byAttach = step.byAttach(outer)
      const { tag } = step
      cases += 4

      for (const [mode, outcome] of [
        ['compose(Path.from)', byFrom],
        ['compose(Path.of)', byOf],
        ['attach(Path.make)', byAttach],
      ] as const) {
        expect(Result.isSuccess(outcome), `step ${stepIdx} ${tag} ${mode}`).toBe(
          Result.isSuccess(direct),
        )
        if (Result.isSuccess(direct) && Result.isSuccess(outcome)) {
          expect(
            Schema.is(OuterWrap)(outcome.success.state),
            `step ${stepIdx} ${tag} ${mode}`,
          ).toBe(true)
          expect(
            normalize(outcome.success.state.inner),
            `step ${stepIdx} ${tag} ${mode} parity`,
          ).toEqual(normalize(direct.success.state))
        } else if (Result.isFailure(direct) && Result.isFailure(outcome)) {
          expect(outcome.failure.why._tag, `step ${stepIdx} ${tag} ${mode} refusal`).toBe(
            direct.failure.why._tag,
          )
        }
      }

      if (Result.isSuccess(direct)) {
        checkHeldInvariants(direct.success.state, `step ${stepIdx} ${tag}`)
        current = direct.success.state
      }
    }
    expect(cases).toBe(480)
  })
})
