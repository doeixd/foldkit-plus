/**
 * Regression tests and widened seeded searches for H2 and H4 of the fourth
 * footprint soundness pass (`docs/design/metakit/probes/soundness-footprints4-2026-12-06.md`).
 * `pnpm mutate packages/metakit/test/soundness-footprints4b.mutations.ts`.
 */
import { rmSync, writeFileSync } from 'node:fs'
import { testFolder } from './support/testFolder.js'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Equal, Option, Result, Schema } from 'effect'
import { afterAll, describe, expect, it } from 'vitest'
import {
  Arr,
  Bool,
  Eq,
  Expr,
  Num,
  Opt,
  Ord,
  Path,
  Rec,
  Sets,
  Transition,
  Verdict,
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
import { LowerUnsupportedError } from '@doeixd/metakit/pass'
import { appendOp, moveOp } from '../src/ops/arrOps.js'
import { toNode, wrap } from '../src/ops/core.js'
import { evalNode } from '../src/ops/eval.js'
import { isHeldList } from '../src/pathStore.js'
import { observedPlanOf } from '../src/transitionObserve.js'
import { readsAt } from './footprintRoots.js'
import { drawBelow } from './support/keys.js'
import { expectEmittedRows } from './support/emittedKeyed.js'

const folder = testFolder('.lowered-soundness-fp4b-')
afterAll(() => rmSync(folder, { recursive: true, force: true }))

let written = 0
const printed = async <F extends (...args: never) => unknown>(
  compiled: F,
): Promise<{ readonly fn: F; readonly source: string }> => {
  const source = Compile.source(compiled)
  const file = join(folder, `fp4b-step${written++}.mjs`)
  writeFileSync(file, source)
  const mod: { readonly default: F } = await import(pathToFileURL(file).href)
  return { fn: mod.default, source }
}

const decodeWrites = Schema.decodeUnknownSync(Schema.Array(Machine.ObservedWrite))

const appendExpr = <Env, E>(
  list: Expr.Expr<Env, ReadonlyArray<E>> | ReadonlyArray<E>,
  item: Expr.Expr<Env, E> | E,
): Expr.Expr<Env, ReadonlyArray<E>> =>
  wrap<Env, ReadonlyArray<E>>(
    Node.Call({
      op: appendOp,
      args: [toNode(list), toNode(item)],
    }),
  )

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const strictDiff = (
  left: unknown,
  right: unknown,
  at = '$',
  checkHeldList = true,
): string | undefined => {
  if (Object.is(left, right)) return undefined
  if (Option.isOption(left) || Option.isOption(right)) {
    if (!Option.isOption(left) || !Option.isOption(right)) {
      return `${at}: Option mismatch`
    }
    if (Option.isNone(left) && Option.isNone(right)) return undefined
    if (Option.isSome(left) && Option.isSome(right)) {
      return strictDiff(left.value, right.value, `${at}.value`, checkHeldList)
    }
    return `${at}: Option None vs Some`
  }
  if (checkHeldList && (isHeldList(left) || isHeldList(right))) {
    if (!isHeldList(left) || !isHeldList(right)) return `${at}: HeldList mismatch`
    if (left.keyField !== right.keyField) return `${at}: HeldList keyField mismatch`
    return strictDiff(left.toArray(), right.toArray(), `${at}[HeldList]`, checkHeldList)
  }
  if (Lowered.isTable(left) || Lowered.isTable(right)) {
    if (!Lowered.isTable(left) || !Lowered.isTable(right)) return `${at}: KeyedTable mismatch`
    if (left.keyField !== right.keyField) return `${at}: KeyedTable keyField mismatch`
    return strictDiff(left.toArray(), right.toArray(), `${at}[KeyedTable]`, checkHeldList)
  }
  if (left instanceof Set || right instanceof Set) {
    if (!(left instanceof Set) || !(right instanceof Set)) return `${at}: Set mismatch`
    if (left.size !== right.size) return `${at}: Set size ${left.size} vs ${right.size}`
    for (const item of left) {
      if (!right.has(item)) return `${at}: Set missing ${String(item)}`
    }
    return undefined
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right)) return `${at}: Array mismatch`
    if (left.length !== right.length) return `${at}: length ${left.length} vs ${right.length}`
    for (let i = 0; i < left.length; i++) {
      const diff = strictDiff(left[i], right[i], `${at}[${i}]`, checkHeldList)
      if (diff !== undefined) return diff
    }
    return undefined
  }
  if (isRecord(left) && isRecord(right)) {
    const leftKeys = Object.keys(left).sort()
    const rightKeys = Object.keys(right).sort()
    if (leftKeys.length !== rightKeys.length || leftKeys.some((k, i) => k !== rightKeys[i])) {
      return `${at}: own keys [${leftKeys.join(',')}] vs [${rightKeys.join(',')}]`
    }
    for (const key of leftKeys) {
      const diff = strictDiff(left[key], right[key], `${at}.${key}`, checkHeldList)
      if (diff !== undefined) return diff
    }
    return undefined
  }
  return `${at}: ${String(left)} !== ${String(right)}`
}

/** A row a page holds, as a read gives it: its Option opened. */
const readPlain = <R extends { readonly note: PageOption }>(row: R) => ({
  ...row,
  note: row.note._tag === 'Some' ? row.note.value : null,
})
type PageOption = { readonly _tag: 'None' } | { readonly _tag: 'Some'; readonly value: string }

// ---------------------------------------------------------------------------
// H2: Compile emits what Transition.step does of a Rec.make field given a list no
//     place holds, and refuses an append to a list keyed by an Option
// ---------------------------------------------------------------------------
describe('H2: Compile handles non-Path arguments to Rec.make keyed fields and chained arr.append', () => {
  it('refuses the outer append when an earlier literal supplied an Option key', () => {
    const list = Arr.keyed(Schema.Struct({ id: Text.wellFormed }), row => row.id)
    const rows = Path.from(Schema.Struct({ rows: list })).rows
    const appended = Node.Call({
      op: appendOp,
      args: [Path.nodeOf(rows), Node.Lit({ value: { id: Option.some('a') } })],
    })
    const outer = Node.Call({
      op: appendOp,
      args: [appended, Node.Lit({ value: { id: 'b' } })],
    })
    // Lowering the inner append alone would refuse with the same text, at the wrong node.
    expect(() => Compile.expr(Expr.fromNode<unknown, unknown>(outer))).toThrow(
      expect.objectContaining({
        parts: [expect.objectContaining({ node: Option.some(outer) })],
      }),
    )
  })

  const RowOpt = Schema.Struct({ id: Schema.Option(Text.wellFormed), v: Schema.Int })
  const ItemsOpt = Arr.keyed(RowOpt, r => r.id)
  const BoxOpt = Schema.Struct({ items: ItemsOpt })

  const RowSet = Schema.Struct({ id: Text.wellFormed, tags: Sets.of(Schema.Int) })
  const ItemsSet = Arr.keyed(RowSet, r => r.id)
  const BoxSet = Schema.Struct({ items: ItemsSet })

  const Holder = Schema.Struct({ key: Text.wellFormed, raw: Schema.Array(RowOpt) })

  const State = Schema.Struct({
    flag: Schema.Boolean,
    kind: Schema.Literals(['a', 'b']),
    x: Schema.Int,
    raw: Schema.Array(RowOpt),
    maybeRaw: Schema.NullOr(Schema.Array(RowOpt)),
    holder: Holder,
    holders: Schema.Array(Holder),
    matrix: Schema.Array(Schema.Array(RowOpt)),
    optKeyed: ItemsOpt,
    setRaw: Schema.Array(RowSet),
    setKeyed: ItemsSet,
  })

  const start: typeof State.Type = {
    flag: true,
    kind: 'a',
    x: 0,
    raw: [
      { id: Option.some('a'), v: 1 },
      { id: Option.none(), v: 2 },
    ],
    maybeRaw: [{ id: Option.some('m'), v: 1 }],
    holder: { key: 'h', raw: [] },
    holders: [{ key: 'h', raw: [{ id: Option.some('h'), v: 1 }] }],
    matrix: [],
    optKeyed: Keyed.empty(ItemsOpt),
    setRaw: [{ id: 'a', tags: new Set([1]) }],
    setKeyed: Keyed.empty(ItemsSet),
  }
  /** Compiled, `step` emits what `Transition.step` does. */
  const agrees = <S>(
    name: string,
    step: Transition.Transition<S, {}, any>,
    from: S & Compile.Held<S>,
  ) => {
    const run = Compile.transition(step)(from, {})
    expect(run.ok && run.emitted, name).toStrictEqual(
      Result.getOrThrow(Transition.step(step, from, {})).emitted,
    )
  }

  it('emits the rows of a Rec.make field keyed by an Option as Transition.step does', () => {
    const T = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.x, 1)],
      emits: ({ state }) => [
        Transition.emit('Built', {
          box: Rec.make(BoxOpt, {
            items: Expr.when(state.flag, { then: state.raw, else: [] }),
          }),
        }),
      ],
    })
    agrees('Expr.when', T, start)

    const TEmpty = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.x, 1)],
      emits: () => [Transition.emit('Built', { box: Rec.make(BoxOpt, { items: [] }) })],
    })
    agrees('no row', TEmpty, start)
  })

  it('emits every other list a term makes as Transition.step does', () => {
    const cases = [
      {
        name: 'Expr.match',
        tx: Transition.make({
          state: State,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.x, 1)],
          emits: ({ state }) => [
            Transition.emit('Built', {
              box: Rec.make(BoxOpt, {
                items: Expr.match(state.kind, { a: state.raw, b: [] }),
              }),
            }),
          ],
        }),
      },
      {
        name: 'Opt.getOrElse (null.coalesce)',
        tx: Transition.make({
          state: State,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.x, 1)],
          emits: ({ state }) => [
            Transition.emit('Built', {
              box: Rec.make(BoxOpt, {
                items: Opt.getOrElse(state.maybeRaw, []),
              }),
            }),
          ],
        }),
      },
      {
        name: 'Arr.keep (Rows)',
        tx: Transition.make({
          state: State,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.x, 1)],
          emits: ({ state }) => [
            Transition.emit('Built', {
              box: Rec.make(BoxOpt, {
                items: Arr.keep(state.raw, r => Ord.gt(r.v, 0)),
              }),
            }),
          ],
        }),
      },
      {
        name: 'arr.append over state.raw with plain literal row',
        tx: Transition.make({
          state: State,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.x, 1)],
          emits: ({ state }) => [
            Transition.emit('Built', {
              box: Rec.make(BoxOpt, {
                items: wrap<
                  { readonly state: typeof State.Type },
                  Path.Read<ReadonlyArray<typeof RowOpt.Type>>
                >(
                  Node.Call({
                    op: appendOp,
                    args: [Path.nodeOf(state.raw), Node.Lit({ value: { id: null, v: 2 } })],
                  }),
                ),
              }),
            }),
          ],
        }),
      },
      {
        name: 'Arr.find with value projection',
        tx: Transition.make({
          state: State,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.x, 1)],
          emits: ({ state }) => [
            Transition.emit('Built', {
              box: Rec.make(BoxOpt, {
                items: Opt.getOrElse(
                  Arr.find(
                    state.holders,
                    h => Eq.is(h.key, 'h'),
                    h => h.raw,
                  ),
                  [],
                ),
              }),
            }),
          ],
        }),
      },
      {
        name: 'Expr.when with nested Lit containing Option key',
        tx: Transition.make({
          state: State,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.x, 1)],
          emits: ({ state }) => [
            Transition.emit('Built', {
              box: Rec.make(BoxOpt, {
                items: wrap<
                  { readonly state: typeof State.Type },
                  Path.Read<ReadonlyArray<typeof RowOpt.Type>>
                >(
                  Node.If({
                    cond: Path.nodeOf(state.flag),
                    then: Node.Lit({ value: [{ id: Option.some('lit'), v: 3 }] }),
                    otherwise: Node.Lit({ value: [] }),
                  }),
                ),
              }),
            }),
          ],
        }),
      },
      {
        name: 'arr.append([], Rec.make(RowOpt, ...))',
        tx: Transition.make({
          state: State,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.x, 1)],
          emits: () => [
            Transition.emit('Built', {
              box: Rec.make(BoxOpt, {
                items: appendExpr([], Rec.make(RowOpt, { id: 'made', v: 4 })),
              }),
            }),
          ],
        }),
      },
    ] as const

    for (const c of cases) agrees(c.name, c.tx, start)

    const p = Path.from(State)
    const box = Rec.make(BoxOpt, { items: Expr.when(p.flag, { then: p.raw, else: [] }) })
    expect(Compile.expr(box)(start)).toStrictEqual({
      ok: true,
      value: Expr.evaluate(box, start),
    })
  })

  it('emits lists of records holding sets, and appends to a keyed list, as Transition.step does', () => {
    const TSetWhen = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.x, 1)],
      emits: ({ state }) => [
        Transition.emit('Built', {
          box: Rec.make(BoxSet, {
            items: Expr.when(state.flag, { then: state.setRaw, else: [] }),
          }),
        }),
      ],
    })
    agrees('TSetWhen', TSetWhen, start)

    const PlainRow = Schema.Struct({ id: Text.wellFormed })
    const PlainItems = Arr.keyed(PlainRow, r => r.id)
    const PlainBox = Schema.Struct({ items: PlainItems })
    const SetHolder = Schema.Struct({ key: Text.wellFormed, setRaw: Schema.Array(RowSet) })
    const SetSourceState = Schema.Struct({
      flag: Schema.Boolean,
      kind: Schema.Literals(['a', 'b']),
      x: Schema.Int,
      setRaw: Schema.Array(RowSet),
      maybeSetRaw: Schema.NullOr(Schema.Array(RowSet)),
      holders: Schema.Array(SetHolder),
    })
    const setSourceCases = [
      {
        name: 'If',
        tx: Transition.make({
          state: SetSourceState,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.x, 1)],
          emits: ({ state }) => [
            Transition.emit('Built', {
              box: Rec.make(PlainBox, {
                items: Expr.when(state.flag, { then: state.setRaw, else: [] }),
              }),
            }),
          ],
        }),
      },
      {
        name: 'Match',
        tx: Transition.make({
          state: SetSourceState,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.x, 1)],
          emits: ({ state }) => [
            Transition.emit('Built', {
              box: Rec.make(PlainBox, {
                items: Expr.match(state.kind, { a: state.setRaw, b: [] }),
              }),
            }),
          ],
        }),
      },
      {
        name: 'null.coalesce',
        tx: Transition.make({
          state: SetSourceState,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.x, 1)],
          emits: ({ state }) => [
            Transition.emit('Built', {
              box: Rec.make(PlainBox, {
                items: Opt.getOrElse(state.maybeSetRaw, []),
              }),
            }),
          ],
        }),
      },
      {
        name: 'Rows.keep',
        tx: Transition.make({
          state: SetSourceState,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.x, 1)],
          emits: ({ state }) => [
            Transition.emit('Built', {
              box: Rec.make(PlainBox, {
                items: Arr.keep(state.setRaw, r => Eq.is(r.id, 'a')),
              }),
            }),
          ],
        }),
      },
      {
        name: 'Rows.find',
        tx: Transition.make({
          state: SetSourceState,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.x, 1)],
          emits: ({ state }) => [
            Transition.emit('Built', {
              box: Rec.make(PlainBox, {
                items: Opt.getOrElse(
                  Arr.find(
                    state.holders,
                    h => Eq.is(h.key, 'h'),
                    h => h.setRaw,
                  ),
                  [],
                ),
              }),
            }),
          ],
        }),
      },
    ] as const
    const { setRaw } = start
    const sets = { ...start, maybeSetRaw: setRaw, holders: [{ key: 'h', setRaw }] }
    for (const c of setSourceCases) agrees(c.name, c.tx, sets)

    const TAppendOptIntoPlainBox = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.x, 1)],
      emits: ({ state }) => [
        Transition.emit('Built', {
          box: Rec.make(PlainBox, {
            items: wrap<{ readonly state: typeof State.Type }, ReadonlyArray<typeof PlainRow.Type>>(
              Node.Call({
                op: appendOp,
                args: [Path.nodeOf(state.raw), Node.Lit({ value: { id: null, v: 2 } })],
              }),
            ),
          }),
        }),
      ],
    })
    agrees('TAppendOptIntoPlainBox', TAppendOptIntoPlainBox, start)

    const TSetLitWhen = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.x, 1)],
      emits: ({ state }) => [
        Transition.emit('Built', {
          box: Rec.make(PlainBox, {
            items: wrap<{ readonly state: typeof State.Type }, ReadonlyArray<typeof PlainRow.Type>>(
              Node.If({
                cond: Path.nodeOf(state.flag),
                then: Node.Lit({ value: [{ id: 'a', tags: new Set([1]) }] }),
                otherwise: Node.Lit({ value: [] }),
              }),
            ),
          }),
        }),
      ],
    })
    agrees('TSetLitWhen', TSetLitWhen, start)

    const TOptLitPlainBox = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.x, 1)],
      emits: ({ state }) => [
        Transition.emit('Built', {
          box: Rec.make(PlainBox, {
            items: wrap<{ readonly state: typeof State.Type }, ReadonlyArray<typeof PlainRow.Type>>(
              Node.If({
                cond: Path.nodeOf(state.flag),
                then: Node.Lit({ value: [{ id: Option.some('a') }] }),
                otherwise: Node.Lit({ value: [] }),
              }),
            ),
          }),
        }),
      ],
    })
    agrees('TOptLitPlainBox', TOptLitPlainBox, start)

    const TOptAppendRecPlainBox = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.x, 1)],
      emits: () => [
        Transition.emit('Built', {
          box: Rec.make(PlainBox, {
            items: wrap<unknown, ReadonlyArray<typeof PlainRow.Type>>(
              Node.Call({
                op: appendOp,
                args: [
                  Node.Lit({ value: [] }),
                  Path.nodeOf(Rec.make(RowOpt, { id: 'made', v: 4 })),
                ],
              }),
            ),
          }),
        }),
      ],
    })
    agrees('TOptAppendRecPlainBox', TOptAppendRecPlainBox, start)

    const TChainedOptAppend = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.x, 1)],
      emits: ({ state }) => [
        Transition.emit('Built', {
          rows: wrap<
            { readonly state: typeof State.Type },
            Path.Read<ReadonlyArray<typeof RowOpt.Type>>
          >(
            Node.Call({
              op: appendOp,
              args: [
                Node.Call({
                  op: appendOp,
                  args: [Path.nodeOf(state.optKeyed), Node.Lit({ value: { id: null, v: 1 } })],
                }),
                Node.Lit({ value: { id: null, v: 2 } }),
              ],
            }),
          ),
        }),
      ],
    })
    // An append asks the keyed list whether the key is there, which a page does not ask of an Option.
    expect(() => Compile.transition(TChainedOptAppend)).toThrow(LowerUnsupportedError)

    const TChainedSetAppend = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.x, 1)],
      emits: ({ state }) => [
        Transition.emit('Built', {
          rows: wrap<{ readonly state: typeof State.Type }, ReadonlyArray<typeof RowSet.Type>>(
            Node.Call({
              op: appendOp,
              args: [
                Node.Call({
                  op: appendOp,
                  args: [Path.nodeOf(state.setKeyed), Node.Lit({ value: { id: 'a', tags: [] } })],
                }),
                Node.Lit({ value: { id: 'b', tags: [] } }),
              ],
            }),
          ),
        }),
      ],
    })
    // A row of literals would need its set built, which an append on a page does not do.
    expect(() => Compile.transition(TChainedSetAppend)).toThrow(LowerUnsupportedError)
  })

  // Any other source of the list says what its rows hold as the place itself does.
  const Env = Path.forSchema(
    Schema.Struct({
      flag: Schema.Boolean,
      kind: Schema.Literals(['a', 'b']),
      setKeyed: ItemsSet,
      maybeSet: Schema.NullOr(ItemsSet),
      groups: Schema.Array(Schema.Struct({ gid: Text.wellFormed, rows: ItemsSet })),
    }),
  )
  const setKeyed = Path.nodeOf(Env.setKeyed)
  it.each([
    ['the place', setKeyed],
    ['a branch', Node.If({ cond: Path.nodeOf(Env.flag), then: setKeyed, otherwise: setKeyed })],
    [
      'a match',
      Node.Match({
        on: Path.nodeOf(Env.kind),
        cases: [
          ['a', setKeyed],
          ['b', setKeyed],
        ],
        otherwise: Option.none(),
      }),
    ],
    ['a fallback', Path.nodeOf(Opt.getOrElse(Env.maybeSet, Env.setKeyed))],
    ['rows kept', Path.nodeOf(Arr.keep(Env.setKeyed, r => Eq.is(r.id, 'a')))],
    [
      'rows moved',
      Node.Call({
        op: moveOp,
        args: [setKeyed, Node.Lit({ value: 'a' }), Node.Lit({ value: 0 })],
      }),
    ],
    [
      'a list found in a row',
      Path.nodeOf(
        Arr.find(
          Env.groups,
          g => Eq.is(g.gid, 'g'),
          g => g.rows,
        ),
      ),
    ],
  ])('refuses to append a literal row holding a set to %s', (_, list) => {
    const appended = wrap<unknown, unknown>(
      Node.Call({ op: appendOp, args: [list, Node.Lit({ value: { id: 'b', tags: [2] } })] }),
    )
    expect(() => Compile.expr(appended)).toThrow('arr.append of a row holding a declared set')
  })

  it('refuses to write a list keyed by an Option', () => {
    const Lists = Schema.Struct({ to: ItemsOpt, from: ItemsOpt })
    const move = Transition.make({
      state: Lists,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.to, state.from)],
    })
    expect(() => Compile.transition(move)).toThrow(
      'a write to a keyed list keyed by an Option field "id"',
    )
  })

  it('continues lowering valid non-Path Rec.make keyed fields (including Option on non-key fields) with full agreement', async () => {
    const RowNote = Schema.Struct({
      id: Text.wellFormed,
      note: Schema.Option(Text.wellFormed),
      v: Schema.Int,
    })
    const ItemsNote = Arr.keyed(RowNote, r => r.id)
    const BoxNote = Schema.Struct({ items: ItemsNote })
    const SNote = Schema.Struct({
      flag: Schema.Boolean,
      x: Schema.Int,
      raw: Schema.Array(RowNote),
    })

    const T = Transition.make({
      state: SNote,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.x, 1)],
      emits: ({ state }) => [
        Transition.emit('Built', {
          box: Rec.make(BoxNote, {
            items: Expr.when(state.flag, { then: state.raw, else: [] }),
          }),
        }),
      ],
    })
    const compiled = Compile.transition(T)
    const { fn: lowered } = await printed(compiled)

    const s0Page: Compile.Held<typeof SNote.Type> = {
      flag: true,
      x: 0,
      raw: [{ id: 'a', note: { _tag: 'Some', value: 'hi' }, v: 1 }],
    }
    const sDupPage: Compile.Held<typeof SNote.Type> = {
      flag: true,
      x: 0,
      raw: [
        { id: 'dup', note: { _tag: 'None' }, v: 1 },
        { id: 'dup', note: { _tag: 'Some', value: 'x' }, v: 2 },
      ],
    }
    for (const page of [s0Page, sDupPage]) {
      const rIn = compiled(page, {})
      const rOut = lowered(page, {})
      if (!rIn.ok || !rOut.ok) throw Error('expected a successful record emission')
      const rows = page.raw.map(readPlain)
      for (const { emitted } of [rIn, rOut])
        expect(emitted).toStrictEqual([{ _tag: 'Built', box: { items: rows } }])
      expect(rOut.writes).toEqual(rIn.writes)
      expect(rOut.state).toEqual(rIn.state)
    }
  })
})

// ---------------------------------------------------------------------------
// H4: Machine.applyObserved and LoweredObserved.applyObserved preserve held
//     values on plain Schema.Array across length changes and variant reorders
// ---------------------------------------------------------------------------
describe('H4: applyObserved and lowered/observed preserve held forms on plain Schema.Array', () => {
  const Row = Schema.Struct({ id: Text.wellFormed, tags: Sets.of(Schema.Int) })
  const State = Schema.Struct({ list: Schema.Array(Row) })

  it('Witness 1 (append): preserves Set on both untouched prior and newly appended plain-array elements', () => {
    const Tappend = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.append(state.list, { id: 'b', tags: Sets.include([2], 3) }),
      ],
    })
    const s0: typeof State.Type = { list: [{ id: 'a', tags: new Set([1]) }] }
    const stepped = Result.getOrThrow(Transition.step(Tappend, s0, {}))
    const obs = Result.getOrThrow(Machine.stepObserved(Tappend, s0, {}))
    const jsonWrites = decodeWrites(JSON.parse(JSON.stringify(obs.writes)))

    const repMem = Machine.applyObserved(s0, obs.writes)
    const repJson = Machine.applyObserved(s0, jsonWrites)
    const repLow = LoweredObserved.applyObserved(s0, jsonWrites)

    expect(strictDiff(stepped.state, repMem)).toBeUndefined()
    expect(strictDiff(stepped.state, repJson)).toBeUndefined()
    expect(strictDiff(stepped.state, repLow, '$', false)).toBeUndefined()
    expect(Schema.is(State)(repMem)).toBe(true)
    expect(Schema.is(State)(repJson)).toBe(true)
    expect(repLow.list.map(r => r.tags instanceof Set)).toEqual([true, true])
  })

  it('Witness 2 (remove): preserves Set on untouched remaining plain-array elements', () => {
    const Trem = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.removeWhere(state.list, r => Eq.is(r.id, 'b'))],
    })
    const s1: typeof State.Type = {
      list: [
        { id: 'a', tags: new Set([1]) },
        { id: 'b', tags: new Set([2]) },
      ],
    }
    const stepped = Result.getOrThrow(Transition.step(Trem, s1, {}))
    const obs = Result.getOrThrow(Machine.stepObserved(Trem, s1, {}))
    const jsonWrites = decodeWrites(JSON.parse(JSON.stringify(obs.writes)))

    const repMem = Machine.applyObserved(s1, obs.writes)
    const repJson = Machine.applyObserved(s1, jsonWrites)
    const repLow = LoweredObserved.applyObserved(s1, jsonWrites)

    expect(strictDiff(stepped.state, repMem)).toBeUndefined()
    expect(strictDiff(stepped.state, repJson)).toBeUndefined()
    expect(strictDiff(stepped.state, repLow, '$', false)).toBeUndefined()
    expect(Schema.is(State)(repMem)).toBe(true)
    expect(repLow.list.map(r => r.tags instanceof Set)).toEqual([true])
  })

  it('preserves direct Set elements, nested Keyed elements, and nested Array<Array<Row>> across length changes', () => {
    const Sub = Schema.Struct({ sid: Text.wellFormed, n: Schema.Int })
    const Subs = Arr.keyed(Sub, s => s.sid)
    const RichState = Schema.Struct({
      sets: Schema.Array(Sets.of(Schema.Int)),
      tables: Schema.Array(Subs),
      grid: Schema.Array(Schema.Array(Row)),
    })

    const TAppendAll = Transition.opaque({
      name: 'AppendRichPlainArrays',
      state: RichState,
      input: Schema.Struct({}),
      reads: ({ state }) => [state.sets, state.tables, state.grid],
      writes: ({ state }) => [state.sets, state.tables, state.grid],
      run: s => ({
        sets: [...s.sets, new Set([2, 3])],
        tables: [...s.tables, Keyed.make(Subs, [{ sid: 's2', n: 2 }])],
        grid: [...s.grid, [{ id: 'g2', tags: new Set([9, 10]) }]],
      }),
    })
    const s0: typeof RichState.Type = {
      sets: [new Set([1])],
      tables: [Keyed.make(Subs, [{ sid: 's1', n: 1 }])],
      grid: [
        [
          { id: 'g0', tags: new Set([5]) },
          { id: 'g1', tags: new Set([6]) },
        ],
      ],
    }
    const stepped = Result.getOrThrow(Transition.step(TAppendAll, s0, {}))
    const obs = Result.getOrThrow(Machine.stepObserved(TAppendAll, s0, {}))
    const jsonWrites = decodeWrites(JSON.parse(JSON.stringify(obs.writes)))

    const repMem = Machine.applyObserved(s0, obs.writes)
    const repJson = Machine.applyObserved(s0, jsonWrites)
    const repLow = LoweredObserved.applyObserved(s0, jsonWrites)

    expect(strictDiff(stepped.state, repMem)).toBeUndefined()
    expect(strictDiff(stepped.state, repJson)).toBeUndefined()
    expect(strictDiff(stepped.state, repLow, '$', false)).toBeUndefined()
    expect(Schema.is(RichState)(repJson)).toBe(true)
    expect(repLow.sets.every(s => s instanceof Set)).toBe(true)
    expect(repLow.tables.every(t => Lowered.isTable(t))).toBe(true)
    expect(repLow.grid[1]![0]!.tags).toBeInstanceOf(Set)
  })

  it('respects tagged-union variants on plain-array append and same-length swap, and preserves tuple slots', () => {
    const VarA = Schema.TaggedStruct('A', { list: Schema.Array(Schema.Int) })
    const VarB = Schema.TaggedStruct('B', { list: Sets.of(Schema.Int) })
    const UState = Schema.Struct({
      items: Schema.Array(Schema.Union([VarA, VarB])),
      pair: Schema.Tuple([Sets.of(Schema.Int), Schema.Array(Schema.Int)]),
    })

    const s0: typeof UState.Type = {
      items: [
        { _tag: 'A', list: [1, 2] },
        { _tag: 'B', list: new Set([3]) },
      ],
      pair: [new Set([10]), [20, 30]],
    }

    const TAppendU = Transition.opaque({
      name: 'AppendUnionAndTuple',
      state: UState,
      input: Schema.Struct({}),
      reads: ({ state }) => [state.items, state.pair],
      writes: ({ state }) => [state.items, state.pair],
      run: s => ({
        items: [...s.items, { _tag: 'B' as const, list: new Set([4, 5]) }],
        pair: [new Set([11, 12]), [21]] as const,
      }),
    })
    const step1 = Result.getOrThrow(Transition.step(TAppendU, s0, {}))
    const obs1 = Result.getOrThrow(Machine.stepObserved(TAppendU, s0, {}))
    const json1 = decodeWrites(JSON.parse(JSON.stringify(obs1.writes)))

    const rep1 = Machine.applyObserved(s0, json1)
    const low1 = LoweredObserved.applyObserved(s0, json1)
    expect(strictDiff(step1.state, rep1)).toBeUndefined()
    expect(strictDiff(step1.state, low1, '$', false)).toBeUndefined()
    expect(Array.isArray(rep1.items[0]!.list)).toBe(true)
    expect(rep1.items[2]!.list).toBeInstanceOf(Set)
    expect(rep1.pair[0]).toBeInstanceOf(Set)
    expect(Array.isArray(rep1.pair[1])).toBe(true)
    expect(low1.pair[0]).toBeInstanceOf(Set)
    expect(Array.isArray(low1.pair[1])).toBe(true)

    // Same-length swap of tagged union elements ([A, B] -> [B, A]) must not drop Set on B or turn A into Set.
    type ItemUnion = Path.Read<typeof VarA.Type | typeof VarB.Type>
    const TSwap = Transition.make({
      state: UState,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.set(
          state.items,
          appendExpr<unknown, ItemUnion>(
            appendExpr<unknown, ItemUnion>([], Rec.make(VarB, { list: [9] })),
            Rec.make(VarA, { list: [8] }),
          ),
        ),
      ],
    })
    const stepSwap = Result.getOrThrow(Transition.step(TSwap, s0, {}))
    const obsSwap = Result.getOrThrow(Machine.stepObserved(TSwap, s0, {}))
    const jsonSwap = decodeWrites(JSON.parse(JSON.stringify(obsSwap.writes)))

    const repSwap = Machine.applyObserved(s0, jsonSwap)
    const lowSwap = LoweredObserved.applyObserved(s0, jsonSwap)
    expect(strictDiff(stepSwap.state, repSwap)).toBeUndefined()
    expect(strictDiff(stepSwap.state, lowSwap, '$', false)).toBeUndefined()
    expect(repSwap.items[0]!.list).toBeInstanceOf(Set)
    expect(Array.isArray(repSwap.items[1]!.list)).toBe(true)
    expect(lowSwap.items[0]!.list).toBeInstanceOf(Set)
    expect(Array.isArray(lowSwap.items[1]!.list)).toBe(true)
  })

  it('revives plain tagged Options alongside Sets across length-changing plain-array writes', () => {
    const OptRow = Schema.Struct({
      id: Text.wellFormed,
      note: Schema.Option(Text.wellFormed),
      tags: Sets.of(Schema.Int),
    })
    const OptState = Schema.Struct({ list: Schema.Array(OptRow) })
    const s0: typeof OptState.Type = {
      list: [{ id: 'a', note: Option.some('hi'), tags: new Set([1]) }],
    }
    const plainWrites: ReadonlyArray<Machine.ObservedWrite> = [
      {
        kind: 'membership',
        path: ['list'],
        value: [
          { id: 'a', note: { _tag: 'Some', value: 'hi' }, tags: [1] },
          { id: 'b', note: { _tag: 'None' }, tags: [2, 3] },
        ],
      },
    ]
    const replayed = Machine.applyObserved(s0, plainWrites)
    expect(Schema.is(OptState)(replayed)).toBe(true)
    expect(Option.isOption(replayed.list[0]!.note)).toBe(true)
    expect(Option.isOption(replayed.list[1]!.note)).toBe(true)
    expect(replayed.list[1]!.tags).toBeInstanceOf(Set)
  })
})

// ---------------------------------------------------------------------------
// Widened seeded searches
// ---------------------------------------------------------------------------
describe('widened seeded searches: Arr.with folds, Pairs over records/Option, Compile Rec.make, observed plain-array replay', () => {
  it('widened search 1: Graph.disjoint & Expr.reads over folds of keyed lists using Arr.with (scalar & Key.by)', () => {
    const Row = Schema.Struct({
      id: Text.wellFormed,
      org: Text.wellFormed,
      seq: Schema.Int,
      qty: Schema.Int,
      flag: Schema.Boolean,
    })
    const ById = Arr.keyed(Row, r => r.id)
    const ByPair = Arr.keyed(
      Row,
      Key.by(r => [r.org, r.seq] as const),
    )
    const State = Schema.Struct({
      rows: ById,
      grid: ByPair,
      rep: Row,
      idx: Schema.Int,
    })
    const Input = Schema.Struct({
      id: Text.wellFormed,
      org: Text.wellFormed,
      seq: Schema.Int,
      qty: Schema.Int,
      flag: Schema.Boolean,
    })
    const p = Path.forEnv({ state: State }).state

    const transitions = [
      Transition.make({
        state: State,
        input: Input,
        apply: ({ state, input }) => [Transition.patch(state.rows, 'b', () => ({ id: input.id }))],
      }),
      Transition.make({
        state: State,
        input: Input,
        apply: ({ state, input }) => [
          Transition.patch(state.rows, 'b', () => ({ qty: input.qty })),
        ],
      }),
      Transition.make({
        state: State,
        input: Input,
        apply: ({ state, input }) => [
          Transition.patch(state.rows, 'b', () => ({ flag: input.flag })),
        ],
      }),
      Transition.make({
        state: State,
        input: Input,
        apply: ({ state, input }) => [
          Transition.patch(state.grid, ['o2', 2], () => ({ org: input.org, seq: input.seq })),
        ],
      }),
      Transition.make({
        state: State,
        input: Input,
        apply: ({ state, input }) => [
          Transition.patch(state.grid, ['o2', 2], () => ({ flag: input.flag })),
        ],
      }),
      Transition.make({
        state: State,
        input: Input,
        apply: ({ state, input }) => [Transition.set(state.rep.qty, input.qty)],
      }),
    ]

    const withRows = Arr.with(p.rows, 0, p.rep)
    const withGrid = Arr.with(p.grid, 0, p.rep)
    const terms = [
      Arr.count(withRows, r => r.flag),
      Arr.sum(withRows, r => r.qty),
      Arr.min(withRows, r => r.qty),
      Arr.max(withRows, r => r.qty),
      Arr.any(withRows, r => r.flag),
      Arr.every(withRows, r => r.flag),
      Arr.find(
        withRows,
        r => r.flag,
        r => r.qty,
      ),
      Arr.count(withGrid, r => r.flag),
      Arr.sum(withGrid, r => r.qty),
      Arr.any(withGrid, r => r.flag),
      Arr.every(withGrid, r => r.flag),
      Arr.find(
        withGrid,
        r => r.flag,
        r => r.qty,
      ),
    ]
    const allTerms: ReadonlyArray<Expr.Expr<{ readonly state: typeof State.Type }, unknown>> = terms

    const nextInt = drawBelow(2026120643)
    const ids = ['a', 'b', 'c', 'd'] as const
    const orgs = ['o1', 'o2', 'o3'] as const
    let checked = 0

    for (let s = 0; s < 20; s++) {
      const state: typeof State.Type = {
        rows: Keyed.make(ById, [
          { id: 'a', org: 'o1', seq: 1, qty: nextInt(5), flag: nextInt(2) === 1 },
          { id: 'b', org: 'o2', seq: 2, qty: nextInt(5), flag: nextInt(2) === 1 },
        ]),
        grid: Keyed.make(ByPair, [
          { id: 'g1', org: 'o1', seq: 1, qty: nextInt(5), flag: nextInt(2) === 1 },
          { id: 'g2', org: 'o2', seq: 2, qty: nextInt(5), flag: nextInt(2) === 1 },
        ]),
        rep: {
          id: ids[nextInt(ids.length)]!,
          org: orgs[nextInt(orgs.length)]!,
          seq: 1 + nextInt(3),
          qty: nextInt(5),
          flag: nextInt(2) === 1,
        },
        idx: nextInt(2),
      }
      const input: typeof Input.Type = {
        id: ids[nextInt(ids.length)]!,
        org: orgs[nextInt(orgs.length)]!,
        seq: 1 + nextInt(3),
        qty: nextInt(5),
        flag: nextInt(2) === 1,
      }

      for (const tx of transitions) {
        const stepped = Transition.step(tx, state, input)
        if (Result.isFailure(stepped)) continue
        const writes = Transition.footprint(tx).writes
        for (const term of allTerms) {
          checked++
          const reads = Graph.readsOf(term, { state: State })
          const node = Path.nodeOf(term)
          const before = evalNode(node, { state })
          const after = evalNode(node, { state: stepped.success.state })
          const same = Equal.equals(before, after)
          if (Graph.disjoint(writes, reads)) {
            expect(same).toBe(true)
          }
          if (!Graph.writesOverlapReads(writes, readsAt(Graph.Root.Env, Expr.reads(term)))) {
            expect(same).toBe(true)
          }
        }
      }
    }
    expect(checked).toBeGreaterThanOrEqual(800)
  })

  it('widened search 2: Pairs.commutes soundness over records, index signatures, and Option holding keyed lists', () => {
    const Item = Schema.Struct({ iid: Text.wellFormed, v: Schema.Int })
    const Items = Arr.keyed(Item, i => i.iid)
    const Nested = Schema.Struct({ items: Items })
    const Row = Schema.Struct({
      id: Text.wellFormed,
      dict: Schema.Record(Schema.String, Items),
      nested: Nested,
      optItems: Schema.Option(Items),
      qty: Schema.Int,
    })
    const Rows = Arr.keyed(Row, r => r.id)
    const State = Schema.Struct({ rows: Rows })
    const Input = Schema.Struct({
      rawDict: Schema.Record(Schema.String, Schema.Array(Item)),
      rawItems: Schema.Array(Item),
      goodItems: Items,
      qty: Schema.Int,
    })

    const transitions = [
      Transition.make({
        state: State,
        input: Input,
        apply: ({ state, input }) => [
          Transition.patch(state.rows, 'x', () => ({ dict: input.rawDict })),
        ],
      }),
      Transition.make({
        state: State,
        input: Input,
        apply: ({ state, input }) => [
          Transition.patch(state.rows, 'x', () => ({
            nested: Rec.make(Nested, { items: input.rawItems }),
          })),
        ],
      }),
      Transition.make({
        state: State,
        input: Input,
        apply: ({ state, input }) => [
          Transition.patch(state.rows, 'x', () => ({ optItems: input.rawItems })),
        ],
      }),
      Transition.make({
        state: State,
        input: Input,
        apply: ({ state, input }) => [
          Transition.patch(state.rows, 'x', () => ({ optItems: input.goodItems })),
        ],
      }),
      Transition.make({
        state: State,
        input: Input,
        apply: ({ state, input }) => [
          Transition.patch(state.rows, 'x', () => ({ qty: input.qty })),
        ],
      }),
      Transition.make({
        state: State,
        input: Input,
        apply: ({ state }) => [Transition.remove(state.rows, 'x')],
      }),
      Transition.make({
        state: State,
        input: Input,
        apply: ({ state }) => [Transition.remove(state.rows, 'y')],
      }),
    ]

    const nextInt = drawBelow(2026120644)
    const keys = ['1', '2'] as const
    const randItems = (): ReadonlyArray<typeof Item.Type> => {
      const len = nextInt(4)
      return Array.from({ length: len }, () => ({
        iid: keys[nextInt(keys.length)]!,
        v: nextInt(5),
      }))
    }
    const randGood = () =>
      Keyed.make(
        Items,
        nextInt(2) === 0 ? [] : [{ iid: keys[nextInt(keys.length)]!, v: nextInt(5) }],
      )

    let pairsChecked = 0
    for (let i = 0; i < transitions.length; i++) {
      for (let j = 0; j < transitions.length; j++) {
        const t1 = transitions[i]!
        const t2 = transitions[j]!
        const verdict = Pairs.commutes(t1, t2)
        if (!Verdict.isTrue(verdict)) continue
        for (let s = 0; s < 15; s++) {
          pairsChecked++
          const state: typeof State.Type = {
            rows: Keyed.make(Rows, [
              {
                id: 'x',
                dict: {},
                nested: { items: Keyed.empty(Items) },
                optItems: Option.none(),
                qty: 1,
              },
              {
                id: 'y',
                dict: {},
                nested: { items: Keyed.empty(Items) },
                optItems: Option.none(),
                qty: 2,
              },
            ]),
          }
          const inp1: typeof Input.Type = {
            rawDict: { k: randItems() },
            rawItems: randItems(),
            goodItems: randGood(),
            qty: nextInt(10),
          }
          const inp2: typeof Input.Type = {
            rawDict: { k: randItems() },
            rawItems: randItems(),
            goodItems: randGood(),
            qty: nextInt(10),
          }
          const ab = Result.flatMap(Transition.step(t1, state, inp1), r1 =>
            Result.map(Transition.step(t2, r1.state, inp2), r2 => ({
              state: r2.state,
              emitted: [...r1.emitted, ...r2.emitted],
            })),
          )
          const ba = Result.flatMap(Transition.step(t2, state, inp2), r2 =>
            Result.map(Transition.step(t1, r2.state, inp1), r1 => ({
              state: r1.state,
              emitted: [...r2.emitted, ...r1.emitted],
            })),
          )
          expect(Result.isSuccess(ab)).toBe(Result.isSuccess(ba))
          if (Result.isSuccess(ab) && Result.isSuccess(ba)) {
            expect(Equal.equals(ab.success.state, ba.success.state)).toBe(true)
          }
        }
      }
    }
    expect(pairsChecked).toBeGreaterThanOrEqual(200)
  })

  it('widened search 3: Compile agreement over non-Path Rec.make keyed fields across 160 generated runs', async () => {
    const Item = Schema.Struct({
      id: Text.wellFormed,
      note: Schema.Option(Text.wellFormed),
      v: Schema.Int,
    })
    const Items = Arr.keyed(Item, i => i.id)
    const Box = Schema.Struct({ items: Items })
    const State = Schema.Struct({
      flag: Schema.Boolean,
      kind: Schema.Literals(['a', 'b']),
      x: Schema.Int,
      raw: Schema.Array(Item),
      maybeRaw: Schema.NullOr(Schema.Array(Item)),
    })

    const transitions = [
      Transition.make({
        state: State,
        input: Schema.Struct({ n: Schema.Int }),
        apply: ({ state, input }) => [Transition.set(state.x, input.n)],
        emits: ({ state }) => [
          Transition.emit('Built', {
            box: Rec.make(Box, { items: Expr.when(state.flag, { then: state.raw, else: [] }) }),
          }),
        ],
      }),
      Transition.make({
        state: State,
        input: Schema.Struct({ n: Schema.Int }),
        apply: ({ state, input }) => [Transition.set(state.x, input.n)],
        emits: ({ state }) => [
          Transition.emit('Built', {
            box: Rec.make(Box, {
              items: Expr.match(state.kind, { a: state.raw, b: [] }),
            }),
          }),
        ],
      }),
      Transition.make({
        state: State,
        input: Schema.Struct({ n: Schema.Int }),
        apply: ({ state, input }) => [Transition.set(state.x, input.n)],
        emits: ({ state }) => [
          Transition.emit('Built', {
            box: Rec.make(Box, { items: Opt.getOrElse(state.maybeRaw, []) }),
          }),
        ],
      }),
      Transition.make({
        state: State,
        input: Schema.Struct({ n: Schema.Int }),
        apply: ({ state, input }) => [Transition.set(state.x, input.n)],
        emits: ({ state }) => [
          Transition.emit('Built', {
            box: Rec.make(Box, { items: Arr.keep(state.raw, r => Ord.gt(r.v, 0)) }),
          }),
        ],
      }),
    ]

    const compiledList = await Promise.all(
      transitions.map(async t => {
        const c = Compile.transition(t)
        const { fn } = await printed(c)
        return { c, fn }
      }),
    )

    const nextInt = drawBelow(2026120645)
    const ids = ['a', 'b', 'c'] as const
    let runs = 0

    for (let s = 0; s < 40; s++) {
      const makeRows = () =>
        Array.from({ length: nextInt(4) }, () => ({
          id: ids[nextInt(ids.length)]!,
          note:
            nextInt(2) === 0
              ? ({ _tag: 'None' } as const)
              : ({ _tag: 'Some', value: `n${nextInt(3)}` } as const),
          v: nextInt(3),
        }))
      const state: Compile.Held<typeof State.Type> = {
        flag: nextInt(2) === 1,
        kind: nextInt(2) === 1 ? 'a' : 'b',
        x: nextInt(5),
        raw: makeRows(),
        maybeRaw: nextInt(2) === 0 ? null : makeRows(),
      }
      const input = { n: nextInt(10) }

      const expected = [
        state.flag ? state.raw : [],
        state.kind === 'a' ? state.raw : [],
        state.maybeRaw ?? [],
        state.raw.filter(row => row.v > 0),
      ]
      for (const [at, { c, fn }] of compiledList.entries()) {
        runs++
        const rIn = c(state, input)
        const rOut = fn(state, input)
        if (!rIn.ok || !rOut.ok) throw Error('expected a successful record emission')
        expect(rOut.writes).toEqual(rIn.writes)
        expect(rOut.state).toEqual(rIn.state)
        const rows = expected[at]!.map(readPlain)
        expectEmittedRows(rIn.emitted[0]!.box.items, rows)
        expectEmittedRows(rOut.emitted[0]!.box.items, rows)
      }
    }
    expect(runs).toBe(160)
  })

  it('widened search 4: stepObserved / applyObserved / LoweredObserved parity over plain arrays with Sets and unions across 240 runs', () => {
    const Row = Schema.Struct({ id: Text.wellFormed, tags: Sets.of(Schema.Int), qty: Schema.Int })
    const VarA = Schema.TaggedStruct('A', { list: Schema.Array(Schema.Int) })
    const VarB = Schema.TaggedStruct('B', { list: Sets.of(Schema.Int) })
    const State = Schema.Struct({
      list: Schema.Array(Row),
      sets: Schema.Array(Sets.of(Schema.Int)),
      variants: Schema.Array(Schema.Union([VarA, VarB])),
    })
    const Input = Schema.Struct({ id: Text.wellFormed, tag: Schema.Int, qty: Schema.Int })

    const transitions = [
      Transition.make({
        state: State,
        input: Input,
        apply: ({ state, input }) => [
          Transition.append(state.list, {
            id: input.id,
            tags: Sets.include(Sets.include([], input.tag), Num.add(input.tag, 1)),
            qty: input.qty,
          }),
        ],
      }),
      Transition.make({
        state: State,
        input: Input,
        apply: ({ state, input }) => [
          Transition.removeWhere(state.list, r => Eq.is(r.id, input.id)),
        ],
      }),
      Transition.opaque({
        name: 'AppendDirectSet',
        state: State,
        input: Input,
        reads: ({ state, input }) => [state.sets, input.tag],
        writes: ({ state }) => [state.sets],
        run: (s, inp) => ({
          ...s,
          sets: [...s.sets, new Set([inp.tag, inp.tag + 2])],
        }),
      }),
      Transition.make({
        state: State,
        input: Input,
        apply: ({ state }) => [Transition.append(state.variants, Rec.make(VarB, { list: [7, 8] }))],
      }),
      Transition.make({
        state: State,
        input: Input,
        apply: ({ state }) => [
          Transition.set(
            state.variants,
            appendExpr<unknown, Path.Read<typeof VarA.Type | typeof VarB.Type>>(
              appendExpr<unknown, Path.Read<typeof VarA.Type | typeof VarB.Type>>(
                [],
                Rec.make(VarB, { list: [1, 2] }),
              ),
              Rec.make(VarA, { list: [3, 4] }),
            ),
          ),
        ],
      }),
      Transition.make({
        state: State,
        input: Input,
        apply: ({ state, input }) => [
          Transition.set(
            state.list,
            appendExpr(
              [],
              Rec.make(Row, {
                id: 'z',
                tags: Sets.include(Sets.include([], input.tag), 9),
                qty: Num.add(input.qty, 1),
              }),
            ),
          ),
        ],
      }),
    ]

    const plan = observedPlanOf(State)
    expect(plan).toBeDefined()
    const nextInt = drawBelow(2026120646)
    const ids = ['a', 'b', 'c'] as const
    let runs = 0

    for (let s = 0; s < 40; s++) {
      const state: typeof State.Type = {
        list: [
          { id: 'a', tags: new Set([1, nextInt(4)]), qty: nextInt(5) },
          ...(nextInt(2) === 1
            ? [{ id: 'b', tags: new Set([2, nextInt(4)]), qty: nextInt(5) }]
            : []),
        ],
        sets: [new Set([nextInt(5)])],
        variants: [
          { _tag: 'A', list: [nextInt(5)] },
          { _tag: 'B', list: new Set([nextInt(5)]) },
        ],
      }
      const input: typeof Input.Type = {
        id: ids[nextInt(ids.length)]!,
        tag: nextInt(5),
        qty: nextInt(5),
      }

      for (const tx of transitions) {
        runs++
        const step = Result.getOrThrow(Transition.step(tx, state, input))
        const obs = Result.getOrThrow(Machine.stepObserved(tx, state, input))
        const jsonW = decodeWrites(JSON.parse(JSON.stringify(obs.writes)))

        const repMem = Machine.applyObserved(state, obs.writes)
        const repJson = Machine.applyObserved(state, jsonW)
        const repSchema = Machine.applyObserved(state, jsonW, { schema: State })
        const repLow = LoweredObserved.applyObserved(state, jsonW)
        const repLowPlan = LoweredObserved.applyObserved(state, jsonW, { plan })

        expect(strictDiff(step.state, repMem)).toBeUndefined()
        expect(strictDiff(step.state, repJson)).toBeUndefined()
        expect(strictDiff(step.state, repSchema)).toBeUndefined()
        expect(strictDiff(step.state, repLow, '$', false)).toBeUndefined()
        expect(strictDiff(step.state, repLowPlan, '$', false)).toBeUndefined()
      }
    }
    expect(runs).toBe(240)
  })
})
