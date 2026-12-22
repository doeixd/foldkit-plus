// Decision row 157 / design review H5 point 4: `Compile` lowers `Schema.Option`
// to Effect 4's plain JSON-encoded shape (`{ _tag: 'None' } | { _tag: 'Some', value }`)
// on an emitted page, with zero imports of Effect.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build as esbuild } from 'esbuild'
import { Option, Result, Schema } from 'effect'
import { afterAll, describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Num, Opt, Path, Rec, Str, Transition } from '../src/index.js'
import * as Compile from '../src/compile.js'
import * as Keyed from '../src/keyed.js'
import * as Lowered from '../src/lowered.js'
import * as Machine from '../src/machine.js'
import * as Node from '../src/node.js'
import * as Operation from '../src/operation.js'
import { evaluateStep } from '../src/transitionRun.js'

const packageDir = new URL('../', import.meta.url)
const folder = join(import.meta.dirname, `.lowered-option-${process.pid}`)
mkdirSync(folder, { recursive: true })
afterAll(() => rmSync(folder, { recursive: true, force: true }))

let written = 0
/** Writes `Compile.source(compiled)` to disk and imports it as a page imports a lowered step. */
const printed = async <F extends (...args: never) => unknown>(
  compiled: F,
): Promise<{ readonly fn: F; readonly file: string; readonly source: string }> => {
  const source = Compile.source(compiled)
  const file = join(folder, `opt-step${written++}.mjs`)
  writeFileSync(file, source)
  const mod: { readonly default: F } = await import(pathToFileURL(file).href)
  return { fn: mod.default, file, source }
}

const seeded = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
type Random = () => number
const pick = <A>(random: Random, items: ReadonlyArray<A>): A =>
  items[Math.floor(random() * items.length)]!

const SEEDS = Array.from({ length: 10 }, (_, i) => i + 1)
const STEPS = 150

/** Walks a keyed table through its B-tree so plain structural equality checks every row in order. */
const walked = (table: Lowered.KeyedTable): ReadonlyArray<unknown> => {
  const held = Keyed.fromTable(table)
  return Array.from({ length: held.size }, (_, i) => Option.getOrThrow(held.at(i)))
}

/** Converts keyed tables and Effect Options into plain wire-encoded values for byte-for-byte comparison. */
const plain = (value: unknown): unknown => {
  if (Option.isOption(value)) {
    return Option.match(value, {
      onNone: () => ({ _tag: 'None' }),
      onSome: inner => ({ _tag: 'Some', value: plain(inner) }),
    })
  }
  if (Lowered.isTable(value)) return walked(value).map(plain)
  if (Array.isArray(value)) return value.map(plain)
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, each]) => [key, plain(each)]))
  }
  return value
}

/** Asserts that emitted step, in-process compiled step, and interpreter agree on state, refusal, emits, writes and no-op identity. */
const assertAllAgree = <S, E, RawState>(
  lowered: Compile.Outcome<S, E>,
  reference: Compile.Outcome<S, E>,
  direct: Result.Result<
    { readonly state: RawState; readonly emitted: ReadonlyArray<unknown> },
    { readonly why: { readonly _tag: string } }
  >,
  givenWire: unknown,
  givenInterpreted: unknown,
  wireOfState: (state: RawState) => unknown,
  at: string,
) => {
  expect(plain(lowered), `${at}: emitted vs reference`).toEqual(plain(reference))
  expect(Result.isSuccess(direct), `${at}: ok vs interpreter`).toBe(lowered.ok)
  if (lowered.ok && reference.ok && Result.isSuccess(direct)) {
    expect(lowered.state === givenWire, `${at}: emitted no-op identity`).toBe(
      reference.state === givenWire,
    )
    expect(lowered.state === givenWire, `${at}: interpreter no-op identity`).toBe(
      direct.success.state === givenInterpreted,
    )
    expect(JSON.stringify(plain(lowered.state)), `${at}: wire byte-for-byte`).toBe(
      JSON.stringify(wireOfState(direct.success.state)),
    )
    expect(plain(lowered.emitted), `${at}: emitted records`).toEqual(plain(direct.success.emitted))
  } else if (!lowered.ok && !reference.ok && Result.isFailure(direct)) {
    expect(lowered.why._tag, `${at}: refusal tag`).toBe(direct.failure.why._tag)
  }
}

// ---------------------------------------------------------------------------
// 1. State with Option fields, nested Option in a struct, Option inputs & supplied
// ---------------------------------------------------------------------------

const Profile = Schema.Struct({
  name: Schema.String,
  nick: Schema.Option(Schema.String),
})
const Box = Schema.Struct({
  label: Schema.Option(Schema.String),
  count: Schema.Option(Schema.Int),
})
const DocState = Schema.Struct({
  note: Schema.Option(Schema.String),
  score: Schema.Option(Schema.Int),
  tier: Schema.Option(Schema.Literals(['gold', 'silver'])),
  profile: Schema.Option(Profile),
  box: Box,
  summary: Schema.String,
})
type DocType = typeof DocState.Type
const encodeDocWire = Schema.encodeSync(Schema.toCodecJson(DocState))

const SetNoteInput = Schema.Struct({ note: Schema.Option(Schema.String) })
const SetProfileInput = Schema.Struct({
  name: Schema.String,
  nick: Schema.Option(Schema.String),
})
const ScoreInput = Schema.Struct({
  delta: Schema.Option(Schema.Int),
})
const TierInput = Schema.Struct({
  tier: Schema.Option(Schema.Literals(['gold', 'silver'])),
})
const EmptyInput = Schema.Struct({})

const plainOpt = <A>(opt: Option.Option<A>): Compile.PlainOption<A> =>
  Option.match(opt, {
    onNone: () => ({ _tag: 'None' }),
    onSome: value => ({ _tag: 'Some', value }),
  })

const wireDoc = (state: DocType): Compile.Held<DocType> => ({
  note: plainOpt(state.note),
  score: plainOpt(state.score),
  tier: plainOpt(state.tier),
  profile: plainOpt(
    Option.map(state.profile, p => ({
      name: p.name,
      nick: plainOpt(p.nick),
    })),
  ),
  box: { label: plainOpt(state.box.label), count: plainOpt(state.box.count) },
  summary: state.summary,
})

const wireLine = (row: OptLineType): Compile.Held<OptLineType> => ({
  id: row.id,
  qty: row.qty,
  note: plainOpt(row.note),
  meta: { tag: plainOpt(row.meta.tag) },
})

const DocMachine = Machine.make({
  state: DocState,
  transitions: {
    // Direct Option write (some/none/no-op), Option input, emitted record reading Option.
    SetNote: Transition.make({
      state: DocState,
      input: SetNoteInput,
      apply: ({ state, input }) => [Transition.set(state.note, input.note)],
      emits: ({ state, input }) => [
        Transition.emit('NoteChanged', {
          prev: Opt.getOrElse(state.note, 'none'),
          next: input.note,
          box: state.box,
        }),
      ],
    }),
    // Opt.isSome guard, Opt.match + Opt.getOrElse (with refusing fallback short-circuited when Some).
    BumpScore: Transition.make({
      state: DocState,
      input: ScoreInput,
      when: ({ state, input }) => Bool.or(Opt.isSome(state.score), Opt.isSome(input.delta)),
      apply: ({ state, input }) => [
        Transition.set(
          state.score,
          Opt.match(input.delta, {
            onNone: () => Opt.map(state.score, s => Num.add(s, 1)),
            onSome: d =>
              Num.add(Opt.getOrElse(state.score, Num.add(Number.MAX_SAFE_INTEGER, 1)), d),
          }),
        ),
        Transition.set(
          state.summary,
          Opt.match(state.note, {
            onNone: () => 'absent',
            onSome: n => Str.upperAscii(Str.trim(n)),
          }),
        ),
      ],
    }),
    // Opt.filter + Opt.isNone + Expr.match over Option<Literals>.
    SetTier: Transition.make({
      state: DocState,
      input: TierInput,
      apply: ({ state, input }) => [
        Transition.set(
          state.tier,
          Opt.filter(input.tier, t => Bool.not(Eq.is(t, state.tier))),
        ),
        Transition.set(
          state.summary,
          Expr.matchOrElse(input.tier, { gold: 'G', silver: 'S' }, 'NONE'),
        ),
      ],
    }),
    // Nested Option in a struct: construct with Rec.make, read through nested Option.
    SetProfile: Transition.make({
      state: DocState,
      input: SetProfileInput,
      apply: ({ state, input }) => [
        Transition.set(state.profile, Rec.make(Profile, { name: input.name, nick: input.nick })),
        Transition.set(
          state.summary,
          Expr.when(Opt.isSome(state.profile.nick), {
            then: Str.concat(Opt.getOrElse(state.profile.name, 'anon'), ':nick'),
            else: Opt.getOrElse(state.profile.name, 'anon'),
          }),
        ),
      ],
    }),
    ClearProfile: Transition.make({
      state: DocState,
      input: EmptyInput,
      when: ({ state }) => Opt.isSome(state.profile),
      apply: ({ state }) => [Transition.set(state.profile, null)],
    }),
    // Record construction with Option fields via Rec.make (some + none) and Rec.with.
    StampBox: Transition.make({
      state: DocState,
      input: EmptyInput,
      apply: ({ state }) => [
        Transition.set(
          state.box,
          Expr.when(Opt.isNone(state.box.label), {
            then: Rec.make(Box, { label: 'stamped', count: null }),
            else: Rec.with(state.box, { label: null, count: 1 }),
          }),
        ),
      ],
    }),
    // Write inside an Option: must refuse with Unwritable matching Transition.step.
    BadProfileWrite: Transition.make({
      state: DocState,
      input: EmptyInput,
      apply: ({ state }) => [Transition.set(state.profile.name, 'illegal')],
    }),
  },
})

const optOf = <A>(random: Random, gen: () => A): Option.Option<A> =>
  random() < 0.4 ? Option.none() : Option.some(gen())

const genDocState = (random: Random): DocType => ({
  note: optOf(random, () => pick(random, ['hi', ' a ', '', 'same', 'hello'])),
  score: optOf(random, () => pick(random, [0, 1, -2, 10, Number.MAX_SAFE_INTEGER])),
  tier: optOf(random, () => pick(random, ['gold', 'silver'] as const)),
  profile: optOf(random, () => ({
    name: pick(random, ['Ada', 'Grace']),
    nick: optOf(random, () => pick(random, ['A', 'G', ''])),
  })),
  box: {
    label: optOf(random, () => pick(random, ['stamped', 'x'])),
    count: optOf(random, () => pick(random, [0, 1, 5])),
  },
  summary: pick(random, ['', 'absent', 'HI', 'G', 'NONE']),
})

type DocMessage = Machine.MessageOf<typeof DocMachine.transitions>
const genDocMessage = (
  random: Random,
): { readonly interpreted: DocMessage; readonly wire: Compile.Held<DocMessage> } => {
  const tag = pick(random, [
    'SetNote',
    'BumpScore',
    'SetTier',
    'SetProfile',
    'ClearProfile',
    'StampBox',
    'BadProfileWrite',
  ] as const)
  switch (tag) {
    case 'SetNote': {
      const input = { note: optOf(random, () => pick(random, ['hi', 'same', 'new', ''])) }
      return {
        interpreted: { _tag: tag, input },
        wire: { _tag: tag, input: { note: plainOpt(input.note) } },
      }
    }
    case 'BumpScore': {
      const input = { delta: optOf(random, () => pick(random, [0, 1, -1, 5])) }
      return {
        interpreted: { _tag: tag, input },
        wire: { _tag: tag, input: { delta: plainOpt(input.delta) } },
      }
    }
    case 'SetTier': {
      const input = { tier: optOf(random, () => pick(random, ['gold', 'silver'] as const)) }
      return {
        interpreted: { _tag: tag, input },
        wire: { _tag: tag, input: { tier: plainOpt(input.tier) } },
      }
    }
    case 'SetProfile': {
      const input = {
        name: pick(random, ['Ada', 'Lin']),
        nick: optOf(random, () => pick(random, ['A', 'L'])),
      }
      return {
        interpreted: { _tag: tag, input },
        wire: { _tag: tag, input: { name: input.name, nick: plainOpt(input.nick) } },
      }
    }
    case 'ClearProfile':
    case 'StampBox':
    case 'BadProfileWrite':
      return { interpreted: { _tag: tag, input: {} }, wire: { _tag: tag, input: {} } }
  }
}

// ---------------------------------------------------------------------------
// 2. Keyed list whose rows hold Option fields (patch, append, insert, remove, Machine.each)
// ---------------------------------------------------------------------------

const LineMeta = Schema.Struct({
  tag: Schema.Option(Schema.String),
})
const OptLine = Schema.Struct({
  id: Schema.String,
  qty: Schema.Int,
  note: Schema.Option(Schema.String),
  meta: LineMeta,
})
type OptLineType = typeof OptLine.Type
const encodeLineWire = Schema.encodeSync(Schema.toCodecJson(OptLine))
const OptLines = Arr.keyed(OptLine, each => each.id)
const OptCartState = Schema.Struct({
  lines: OptLines,
  coupon: Schema.Option(Schema.String),
  notedCount: Schema.Int,
})
type OptCartType = typeof OptCartState.Type
const encodeCouponWire = Schema.encodeSync(Schema.toCodecJson(Schema.Option(Schema.String)))

const wireOfCart = (state: OptCartType) => ({
  lines: state.lines.toArray().map(row => encodeLineWire(row)),
  coupon: encodeCouponWire(state.coupon),
  notedCount: state.notedCount,
})

const RowNoteInput = Schema.Struct({
  note: Schema.Option(Schema.String),
})
const RowTagInput = Schema.Struct({
  tag: Schema.Option(Schema.String),
})
const OptLineMachine = Machine.make({
  state: OptLine,
  transitions: {
    RowNote: Transition.make({
      state: OptLine,
      input: RowNoteInput,
      apply: ({ state, input }) => [Transition.set(state.note, input.note)],
    }),
    RowTag: Transition.make({
      state: OptLine,
      input: RowTagInput,
      apply: ({ state, input }) => [Transition.set(state.meta.tag, input.tag)],
    }),
    // H1: child guard returning null when Option is None must agree (Guard({ answer: null })).
    BumpIfUrgent: Transition.make({
      state: OptLine,
      input: EmptyInput,
      when: ({ state }) => Eq.is(state.note, 'urgent'),
      apply: ({ state }) => [Transition.set(state.qty, Num.add(state.qty, 1))],
    }),
  },
})

const PatchNoteInput = Schema.Struct({
  id: Schema.String,
  note: Schema.Option(Schema.String),
})
const AddLineInput = Schema.Struct({
  id: Schema.String,
  qty: Schema.Int,
  note: Schema.Option(Schema.String),
  tag: Schema.Option(Schema.String),
})
const WholeLineInput = Schema.Struct({
  row: OptLine,
})
const IdInput = Schema.Struct({ id: Schema.String })

const eachPlaced = Machine.each(Path.from(OptCartState).lines, OptLineMachine).transitions

const commonCartTransitions = {
  InsertLine: Transition.make({
    state: OptCartState,
    input: AddLineInput,
    apply: ({ state, input }) => [
      Transition.insert(state.lines, {
        id: input.id,
        qty: input.qty,
        note: input.note,
        meta: Rec.make(LineMeta, { tag: input.tag }),
      }),
    ],
  }),
  AppendWhole: Transition.make({
    state: OptCartState,
    input: WholeLineInput,
    apply: ({ state, input }) => [Transition.append(state.lines, input.row)],
  }),
  RemoveLine: Transition.make({
    state: OptCartState,
    input: IdInput,
    apply: ({ state, input }) => [Transition.remove(state.lines, input.id)],
  }),
  CountNoted: Transition.make({
    state: OptCartState,
    input: EmptyInput,
    when: ({ state }) => Arr.any(state.lines, row => Opt.isSome(row.note)),
    apply: ({ state }) => [
      Transition.set(
        state.notedCount,
        Arr.count(state.lines, row => Bool.or(Opt.isSome(row.note), Opt.isSome(row.meta.tag))),
      ),
    ],
  }),
  CopyFirstNote: Transition.make({
    state: OptCartState,
    input: IdInput,
    apply: ({ state, input }) => [
      Transition.set(
        state.coupon,
        Arr.find(
          state.lines,
          row => Eq.is(row.id, input.id),
          row => row.note,
        ),
      ),
    ],
  }),
}

const HandOptCartMachine = Machine.make({
  state: OptCartState,
  transitions: {
    ...commonCartTransitions,
    PatchNote: Transition.make({
      state: OptCartState,
      input: PatchNoteInput,
      apply: ({ state, input }) => [
        Transition.patch(state.lines, input.id, () => ({ note: input.note })),
      ],
    }),
  },
})

const PlacedOptCartMachine = Machine.make({
  state: OptCartState,
  transitions: {
    ...eachPlaced,
    ...commonCartTransitions,
  },
})

const genCartState = (
  random: Random,
): {
  readonly interpreted: OptCartType
  readonly wire: Compile.Held<OptCartType>
} => {
  const ids = [
    ...new Set(
      Array.from({ length: Math.floor(random() * 4) }, () => pick(random, ['a', 'b', 'c'])),
    ),
  ]
  const rows: ReadonlyArray<OptLineType> = ids.map(id => ({
    id,
    qty: pick(random, [0, 1, 2]),
    note: optOf(random, () => pick(random, ['urgent', 'gift', ''])),
    meta: { tag: optOf(random, () => pick(random, ['vip', 'sale'])) },
  }))
  const coupon = optOf(random, () => pick(random, ['SAVE10', 'urgent']))
  const notedCount = pick(random, [0, 1, 2])
  return {
    interpreted: { lines: Keyed.make(OptLines, rows), coupon, notedCount },
    wire: {
      lines: Lowered.keyed('id', rows.map(wireLine)),
      coupon: plainOpt(coupon),
      notedCount,
    },
  }
}

type HandCartMessage = Machine.MessageOf<typeof HandOptCartMachine.transitions>
const genHandCartMessage = (
  random: Random,
): { readonly interpreted: HandCartMessage; readonly wire: Compile.Held<HandCartMessage> } => {
  const tag = pick(random, [
    'PatchNote',
    'InsertLine',
    'AppendWhole',
    'RemoveLine',
    'CountNoted',
    'CopyFirstNote',
  ] as const)
  const id = pick(random, ['a', 'b', 'c', 'd'])
  switch (tag) {
    case 'PatchNote': {
      const input = { id, note: optOf(random, () => pick(random, ['urgent', 'gift', 'other'])) }
      return {
        interpreted: { _tag: tag, input },
        wire: { _tag: tag, input: { id, note: plainOpt(input.note) } },
      }
    }
    case 'InsertLine': {
      const input = {
        id,
        qty: pick(random, [1, 2]),
        note: optOf(random, () => pick(random, ['hi', 'gift'])),
        tag: optOf(random, () => pick(random, ['vip'])),
      }
      return {
        interpreted: { _tag: tag, input },
        wire: {
          _tag: tag,
          input: { id, qty: input.qty, note: plainOpt(input.note), tag: plainOpt(input.tag) },
        },
      }
    }
    case 'AppendWhole': {
      const row: OptLineType = {
        id,
        qty: 1,
        note: optOf(random, () => pick(random, ['whole'])),
        meta: { tag: optOf(random, () => pick(random, ['t'])) },
      }
      return {
        interpreted: { _tag: tag, input: { row } },
        wire: { _tag: tag, input: { row: wireLine(row) } },
      }
    }
    case 'RemoveLine':
    case 'CopyFirstNote':
      return { interpreted: { _tag: tag, input: { id } }, wire: { _tag: tag, input: { id } } }
    case 'CountNoted':
      return { interpreted: { _tag: tag, input: {} }, wire: { _tag: tag, input: {} } }
  }
}

type PlacedCartMessage = Machine.MessageOf<typeof PlacedOptCartMachine.transitions>
const genPlacedCartMessage = (
  random: Random,
): { readonly interpreted: PlacedCartMessage; readonly wire: Compile.Held<PlacedCartMessage> } => {
  const tag = pick(random, [
    'RowNote',
    'RowTag',
    'BumpIfUrgent',
    'InsertLine',
    'AppendWhole',
    'RemoveLine',
    'CountNoted',
    'CopyFirstNote',
  ] as const)
  const id = pick(random, ['a', 'b', 'c', 'd'])
  switch (tag) {
    case 'RowNote': {
      const input = { id, note: optOf(random, () => pick(random, ['urgent', 'new', ''])) }
      return {
        interpreted: { _tag: tag, input },
        wire: { _tag: tag, input: { id, note: plainOpt(input.note) } },
      }
    }
    case 'RowTag': {
      const input = { id, tag: optOf(random, () => pick(random, ['vip', 'new'])) }
      return {
        interpreted: { _tag: tag, input },
        wire: { _tag: tag, input: { id, tag: plainOpt(input.tag) } },
      }
    }
    case 'InsertLine': {
      const input = {
        id,
        qty: pick(random, [1, 2]),
        note: optOf(random, () => pick(random, ['hi', 'gift'])),
        tag: optOf(random, () => pick(random, ['vip'])),
      }
      return {
        interpreted: { _tag: tag, input },
        wire: {
          _tag: tag,
          input: { id, qty: input.qty, note: plainOpt(input.note), tag: plainOpt(input.tag) },
        },
      }
    }
    case 'AppendWhole': {
      const row: OptLineType = {
        id,
        qty: 1,
        note: optOf(random, () => pick(random, ['whole'])),
        meta: { tag: optOf(random, () => pick(random, ['t'])) },
      }
      return {
        interpreted: { _tag: tag, input: { row } },
        wire: { _tag: tag, input: { row: wireLine(row) } },
      }
    }
    case 'BumpIfUrgent':
    case 'RemoveLine':
    case 'CopyFirstNote':
      return { interpreted: { _tag: tag, input: { id } }, wire: { _tag: tag, input: { id } } }
    case 'CountNoted':
      return { interpreted: { _tag: tag, input: {} }, wire: { _tag: tag, input: {} } }
  }
}

// ---------------------------------------------------------------------------
// 3. Machine.states entering states with Option fields + Supplied Option
// ---------------------------------------------------------------------------

const CouponStateSchema = Schema.Union([
  Schema.TaggedStruct('Draft', { coupon: Schema.Option(Schema.String) }),
  Schema.TaggedStruct('Applied', { code: Schema.String, note: Schema.Option(Schema.String) }),
])
const CouponMachine = Machine.make({
  states: Machine.states({
    Draft: { coupon: Schema.Option(Schema.String) },
    Applied: { code: Schema.String, note: Schema.Option(Schema.String) },
  }),
  start: ({ state }) => state.Draft({ coupon: Option.none() }),
  transitions: ({ state, on }) => ({
    Apply: on(Schema.Struct({ code: Schema.String, note: Schema.Option(Schema.String) }))
      .from(state.Draft)
      .to(state.Applied, ({ input }) => ({ code: input.code, note: input.note })),
    Clear: on(EmptyInput)
      .from(state.Applied)
      .to(state.Draft, () => ({ coupon: null })),
  }),
})
const encodeCouponStateWire = Schema.encodeSync(Schema.toCodecJson(CouponStateSchema))

const SuppliedOptTransition = Transition.make({
  state: Schema.Struct({ actor: Schema.Option(Schema.String), count: Schema.Int }),
  input: Schema.Struct({ by: Schema.Option(Schema.Int) }),
  supplied: { who: Schema.Option(Schema.String) },
  when: ({ supplied }) => Opt.isSome(supplied.who),
  apply: ({ state, input, supplied }) => [
    Transition.set(state.actor, supplied.who),
    Transition.set(state.count, Num.add(state.count, Opt.getOrElse(input.by, 1))),
  ],
})

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('Compile lowers Schema.Option to Effect 4 JSON-encoded plain shape', () => {
  it('matches Schema.toCodecJson(Schema.Option) byte for byte across generated DocMachine steps (some/none, nested Option in struct)', async () => {
    const compiled = Compile.machine(DocMachine)
    const { fn: lowered } = await printed(compiled)
    let cases = 0
    for (const seed of SEEDS) {
      const random = seeded(seed)
      for (let step = 0; step < STEPS; step++) {
        const interpState = genDocState(random)
        const wireState = wireDoc(interpState)
        expect(wireState).toEqual(encodeDocWire(interpState))
        const msg = genDocMessage(random)
        const direct = Machine.dispatch(DocMachine, interpState, msg.interpreted)
        const reference = compiled(wireState, msg.wire)
        const emitted = lowered(wireState, msg.wire)
        assertAllAgree(
          emitted,
          reference,
          direct,
          wireState,
          interpState,
          encodeDocWire,
          `doc seed ${seed} step ${step} (${msg.wire._tag})`,
        )
        cases++
      }
    }
    expect(cases).toBe(SEEDS.length * STEPS)
  })

  it('agrees across generated keyed-list steps where rows hold Option fields (patch, insert, append, folds, Machine.each)', async () => {
    const compiledHand = Compile.machine(HandOptCartMachine)
    const { fn: loweredHand } = await printed(compiledHand)
    const compiledPlaced = Compile.machine(PlacedOptCartMachine)
    const { fn: loweredPlaced } = await printed(compiledPlaced)
    let cases = 0
    for (const seed of SEEDS) {
      const random = seeded(seed)
      for (let step = 0; step < STEPS; step++) {
        const { interpreted: interpState, wire: wireState } = genCartState(random)
        const handMsg = genHandCartMessage(random)
        assertAllAgree(
          loweredHand(wireState, handMsg.wire),
          compiledHand(wireState, handMsg.wire),
          Machine.dispatch(HandOptCartMachine, interpState, handMsg.interpreted),
          wireState,
          interpState,
          wireOfCart,
          `hand cart seed ${seed} step ${step} (${handMsg.wire._tag})`,
        )
        const placedMsg = genPlacedCartMessage(random)
        assertAllAgree(
          loweredPlaced(wireState, placedMsg.wire),
          compiledPlaced(wireState, placedMsg.wire),
          Machine.dispatch(PlacedOptCartMachine, interpState, placedMsg.interpreted),
          wireState,
          interpState,
          wireOfCart,
          `placed cart seed ${seed} step ${step} (${placedMsg.wire._tag})`,
        )
        cases += 2
      }
    }
    expect(cases).toBe(SEEDS.length * STEPS * 2)
    // Two compiled machines and 3,000 three-way keyed-list steps: ~3.7 s locally, past the 5 s default on CI.
  }, 20_000)

  it('agrees on Machine.states entering Option-bearing states and on Option in supplied values', async () => {
    const compiledCoupon = Compile.machine(CouponMachine)
    const { fn: loweredCoupon } = await printed(compiledCoupon)
    const random = seeded(42)
    for (let i = 0; i < 100; i++) {
      const coupon = optOf(random, () => 'C1')
      const note = optOf(random, () => 'N1')
      const isDraft = random() < 0.5
      const interpState = isDraft
        ? { _tag: 'Draft' as const, coupon }
        : { _tag: 'Applied' as const, code: 'X', note }
      const wireState = isDraft
        ? { _tag: 'Draft' as const, coupon: plainOpt(coupon) }
        : { _tag: 'Applied' as const, code: 'X', note: plainOpt(note) }
      expect(wireState).toEqual(encodeCouponStateWire(interpState))
      const isApply = random() < 0.6
      const applyInput = { code: 'PROMO', note: optOf(random, () => 'ok') }
      const interpMsg = isApply
        ? { _tag: 'Apply' as const, input: applyInput }
        : { _tag: 'Clear' as const, input: {} }
      const wireMsg = isApply
        ? {
            _tag: 'Apply' as const,
            input: { code: applyInput.code, note: plainOpt(applyInput.note) },
          }
        : { _tag: 'Clear' as const, input: {} }
      const direct = Machine.dispatch(CouponMachine, interpState, interpMsg)
      const reference = compiledCoupon(wireState, wireMsg)
      const emitted = loweredCoupon(wireState, wireMsg)
      assertAllAgree(
        emitted,
        reference,
        direct,
        wireState,
        interpState,
        encodeCouponStateWire,
        `states step ${i}`,
      )
    }

    const compiledSup = Compile.transition(SuppliedOptTransition)
    const { fn: loweredSup } = await printed(compiledSup)
    const encodeSupState = Schema.encodeSync(
      Schema.toCodecJson(Schema.Struct({ actor: Schema.Option(Schema.String), count: Schema.Int })),
    )
    for (const who of [Option.none<string>(), Option.some('alice')]) {
      for (const by of [Option.none<number>(), Option.some(3)]) {
        const interpState = { actor: Option.none<string>(), count: 10 }
        const wireState = { actor: plainOpt(interpState.actor), count: 10 }
        expect(wireState).toEqual(encodeSupState(interpState))
        const direct = evaluateStep(SuppliedOptTransition, interpState, { by }, [{ who }])
        const reference = compiledSup(wireState, { by: plainOpt(by) }, { who: plainOpt(who) })
        const emitted = loweredSup(wireState, { by: plainOpt(by) }, { who: plainOpt(who) })
        assertAllAgree(
          emitted,
          reference,
          direct,
          wireState,
          interpState,
          encodeSupState,
          `supplied who=${Option.isSome(who)} by=${Option.isSome(by)}`,
        )
      }
    }
  })

  it('returns early on invalid Option inputs and supplied values, agreeing with Schema.is(toCodecJson)', async () => {
    const OptInputSchema = Schema.Struct({
      n: Schema.Option(Schema.Int),
      any: Schema.Option(Schema.Unknown),
      nested: Schema.Option(Schema.Struct({ label: Schema.Option(Schema.String) })),
    })
    const CheckStep = Transition.make({
      state: Schema.Struct({ ok: Schema.Int }),
      input: OptInputSchema,
      supplied: { token: Schema.Option(Schema.String) },
      apply: ({ state, input }) => [
        Transition.set(state.ok, Num.add(state.ok, Opt.getOrElse(input.n, 0))),
      ],
    })
    const compiled = Compile.transition(CheckStep)
    const { fn: lowered } = await printed(compiled)
    const isWireInput = Schema.is(Schema.toEncoded(Schema.toCodecJson(OptInputSchema)))
    const isWireSupplied = Schema.is(
      Schema.toEncoded(Schema.toCodecJson(Schema.Struct({ token: Schema.Option(Schema.String) }))),
    )

    const optCandidates: ReadonlyArray<unknown> = [
      { _tag: 'None' },
      { _tag: 'Some', value: 0 },
      { _tag: 'Some', value: 7 },
      { _tag: 'Some', value: 1.5 },
      { _tag: 'Some', value: Number.NaN },
      { _tag: 'Some', value: 'not-int' },
      { _tag: 'Some' }, // missing `value` key
      { _tag: 'Other', value: 1 },
      {},
      [],
      Object.assign([], { _tag: 'None' }),
      null,
      undefined,
      42,
      'None',
    ]
    const anyCandidates: ReadonlyArray<unknown> = [
      { _tag: 'None' },
      { _tag: 'Some', value: null },
      { _tag: 'Some', value: 'x' },
      { _tag: 'Some' }, // missing `value` key: must fail even when inner is Unknown
    ]
    const nestedCandidates: ReadonlyArray<unknown> = [
      { _tag: 'None' },
      { _tag: 'Some', value: { label: { _tag: 'None' } } },
      { _tag: 'Some', value: { label: { _tag: 'Some', value: 'hi' } } },
      { _tag: 'Some', value: { label: { _tag: 'Some', value: 99 } } },
      { _tag: 'Some', value: { label: { _tag: 'Some' } } },
      { _tag: 'Some', value: {} },
      { _tag: 'Some' },
      null,
    ]
    const suppliedCandidates: ReadonlyArray<unknown> = [
      { token: { _tag: 'None' } },
      { token: { _tag: 'Some', value: 'tok' } },
      { token: { _tag: 'Some', value: 123 } },
      { token: { _tag: 'Some' } },
      { token: null },
      {},
    ]

    const outcomeOk = (value: unknown): boolean =>
      typeof value === 'object' && value !== null && 'ok' in value && value.ok === true

    for (const n of optCandidates) {
      for (const nested of nestedCandidates) {
        const input = { n, any: { _tag: 'None' }, nested }
        const sup = { token: { _tag: 'Some', value: 'tok' } }
        const refOut = Reflect.apply(compiled, undefined, [{ ok: 0 }, input, sup])
        const lowOut = Reflect.apply(lowered, undefined, [{ ok: 0 }, input, sup])
        expect(lowOut).toEqual(refOut)
        const expectedValid = isWireInput(input)
        expect(outcomeOk(lowOut)).toBe(expectedValid)
        if (!expectedValid) {
          expect(lowOut).toEqual({ ok: false, why: { _tag: 'Input' } })
        }
      }
    }

    for (const any of anyCandidates) {
      const input = { n: { _tag: 'None' }, any, nested: { _tag: 'None' } }
      const sup = { token: { _tag: 'Some', value: 'tok' } }
      const refOut = Reflect.apply(compiled, undefined, [{ ok: 0 }, input, sup])
      const lowOut = Reflect.apply(lowered, undefined, [{ ok: 0 }, input, sup])
      expect(lowOut).toEqual(refOut)
      const expectedValid = isWireInput(input)
      expect(outcomeOk(lowOut)).toBe(expectedValid)
      if (!expectedValid) {
        expect(lowOut).toEqual({ ok: false, why: { _tag: 'Input' } })
      }
    }

    for (const sup of suppliedCandidates) {
      const validInput = {
        n: { _tag: 'Some', value: 2 },
        any: { _tag: 'Some', value: 'ok' },
        nested: { _tag: 'None' },
      }
      const refOut = Reflect.apply(compiled, undefined, [{ ok: 0 }, validInput, sup])
      const lowOut = Reflect.apply(lowered, undefined, [{ ok: 0 }, validInput, sup])
      expect(lowOut).toEqual(refOut)
      const expectedValid = isWireSupplied(sup)
      expect(outcomeOk(lowOut)).toBe(expectedValid)
      if (!expectedValid) {
        expect(lowOut).toEqual({ ok: false, why: { _tag: 'Supplied' } })
      }
    }
  })

  // `Rec.make` gives each field its write plan; a term built from data names only which fields are Options.
  it('holds an Option field of a record whose field list is data, with no write plan', async () => {
    const Held = Schema.Struct({ note: Schema.NullOr(Schema.String) })
    const { node: note } = Expr.in({ state: Held }, ({ state }) => state.note)
    const built = Expr.fromNode<{ readonly state: typeof Held.Type }, unknown>(
      Node.Call({ op: Rec.makeOp, args: [Node.Lit({ value: [['label', true]] }), note] }),
    )
    const compiled = Compile.expr(built)
    const { fn: onPage } = await printed(compiled)
    for (const [held, option, plain] of [
      ['ok', Option.some('ok'), { _tag: 'Some', value: 'ok' }],
      [null, Option.none(), { _tag: 'None' }],
    ] as const) {
      const env = { state: { note: held } }
      expect(Expr.evaluate(built, env)).toEqual({ label: option })
      expect(compiled(env)).toEqual({ ok: true, value: { label: option } })
      expect(onPage(env)).toEqual({ ok: true, value: { label: plain } })
    }
  })

  it('lowers Compile.expr reading Option fields and building Option records', async () => {
    const State = Schema.Struct({
      note: Schema.Option(Schema.String),
      count: Schema.Option(Schema.Int),
    })
    const labelExpr = Expr.in({ state: State }, ({ state }) =>
      Opt.match(state.note, {
        onNone: () => 'empty',
        onSome: n => Str.upperAscii(n),
      }),
    )
    const makeBoxExpr = Expr.in({ state: State }, ({ state }) =>
      Rec.make(Box, { label: state.note, count: Opt.map(state.count, n => Num.add(n, 1)) }),
    )
    const compiledLabel = Compile.expr(labelExpr)
    const { fn: loweredLabel } = await printed(compiledLabel)
    const compiledBox = Compile.expr(makeBoxExpr)
    const { fn: loweredBox } = await printed(compiledBox)

    for (const note of [{ _tag: 'None' as const }, { _tag: 'Some' as const, value: 'ok' }]) {
      for (const count of [{ _tag: 'None' as const }, { _tag: 'Some' as const, value: 4 }]) {
        const env = { state: { note, count } }
        expect(loweredLabel(env)).toEqual(compiledLabel(env))
        const expectedPlain = {
          label: note._tag === 'Some' ? { _tag: 'Some', value: note.value } : { _tag: 'None' },
          count:
            count._tag === 'Some' ? { _tag: 'Some', value: count.value + 1 } : { _tag: 'None' },
        }
        const expectedHost = {
          label: note._tag === 'Some' ? Option.some(note.value) : Option.none(),
          count: count._tag === 'Some' ? Option.some(count.value + 1) : Option.none(),
        }
        // The reference's own answer, which both compiled forms are held to.
        const held = {
          note: expectedHost.label,
          count: count._tag === 'Some' ? Option.some(count.value) : Option.none(),
        }
        expect(Expr.evaluate(makeBoxExpr, { state: held })).toEqual(expectedHost)
        expect(loweredBox(env)).toEqual({ ok: true, value: expectedPlain })
        expect(compiledBox(env)).toEqual({ ok: true, value: expectedHost })
      }
    }

    // Direct Node.Lit containing Effect Options lowers to the plain tagged shape.
    const litExpr = Expr.fromNode<unknown, Option.Option<number>>(
      Node.Lit({ value: Option.some(42) }),
    )
    const compiledLit = Compile.expr(litExpr)
    const { fn: loweredLit } = await printed(compiledLit)
    expect(loweredLit({})).toEqual({ ok: true, value: { _tag: 'Some', value: 42 } })
    expect(compiledLit({})).toEqual({ ok: true, value: { _tag: 'Some', value: 42 } })
  })

  it('emitted steps holding Option import no module of Effect (source and esbuild closure)', async () => {
    const compiledList = [
      Compile.machine(DocMachine),
      Compile.machine(HandOptCartMachine),
      Compile.machine(PlacedOptCartMachine),
      Compile.machine(CouponMachine),
      Compile.transition(SuppliedOptTransition),
    ] as const

    for (const compiled of compiledList) {
      const { file, source } = await printed(compiled)
      const specifiers = [...source.matchAll(/from "([^"]+)"/g)].map(match => match[1])
      expect(specifiers).toEqual(['@doeixd/metakit/lowered'])
      expect(source).not.toMatch(/['"]effect(?:\/|['"])/)

      const { metafile } = await esbuild({
        absWorkingDir: fileURLToPath(packageDir),
        entryPoints: [file],
        bundle: true,
        write: false,
        metafile: true,
        format: 'esm',
        platform: 'browser',
        conditions: ['foldkit-plus:source'],
        external: ['effect', 'effect/*'],
        treeShaking: false,
      })
      const inputs = Object.entries(metafile.inputs)
      const externals = inputs.flatMap(([, input]) =>
        input.imports.filter(link => link.external).map(link => link.path),
      )
      expect(externals).toEqual([])
      const metakitModules = inputs
        .map(([path]) => path.replace(/^src\//, ''))
        .filter(path => path.endsWith('.ts'))
      // `stateCopy` is the copy the `Written` check reads (row 240), on the walk `copyWalk`, with `stateCopyStop` its refusal, `stateCopyMarks` and `stateCopyBuiltins` its marks and built-in copiers; `readOnce` an expression's read of its environment, `platform` the functions it captures at load (row 241); `absent`, `keyRow`, `placeBefore`, `plainOption` and `portable` the key-left-out marker (#887, ce46bd8a2), the key kernel, what stood where a write goes, the plain-Option rule and the text leaf the runtime asks; none imports Effect.
      expect(
        metakitModules.every(path =>
          /^(?:absent|lowered\w*|keyedTable|keyedTree|keyedIndex|keyRow|placeBefore|plainOption|portable|stateCopy|stateCopyStop|stateCopyMarks|stateCopyBuiltins|copyWalk|readOnce|platform)\.ts$/.test(
            path,
          ),
        ),
      ).toBe(true)
    }
  })

  it('refuses unlowerable operators over Option by naming the operator, never the whole machine', () => {
    const State = Schema.Struct({
      n: Schema.Option(Schema.Int),
      items: Schema.Array(Schema.Struct({ qty: Schema.Option(Schema.Int) })),
    })
    const DivArm = Transition.make({
      state: State,
      input: EmptyInput,
      apply: ({ state }) => [Transition.set(state.n, Num.div(state.n, 2, { rounding: 'floor' }))],
    })
    const SumArm = Transition.make({
      state: State,
      input: EmptyInput,
      apply: ({ state }) => [
        Transition.set(
          state.n,
          Arr.sum(state.items, r => r.qty),
        ),
      ],
    })
    const Twice = Operation.define({
      id: 'test.optTwice',
      version: 1,
      args: [Schema.Int],
      returns: Schema.Int,
      nulls: 'strict',
    })
    const ForeignArm = Transition.make({
      state: State,
      input: EmptyInput,
      apply: ({ state }) => [Transition.set(state.n, Twice(state.n))],
    })
    const GoodArm = Transition.make({
      state: State,
      input: EmptyInput,
      apply: ({ state }) => [
        Transition.set(
          state.n,
          Opt.map(state.n, v => Num.add(v, 1)),
        ),
      ],
    })

    // Good arm over the same Option-bearing state lowers cleanly.
    expect(() => Compile.transition(GoodArm)).not.toThrow()
    // An unlowerable operator names the operator, never "holds an Option".
    expect(() => Compile.transition(DivArm)).toThrow(/num\.div has no lowering/)
    expect(() => Compile.transition(SumArm)).toThrow(/the fold sum has no lowering/)
    expect(() => Compile.transition(ForeignArm)).toThrow(/test\.optTwice@1 has no lowering/)
    expect(() =>
      Compile.machine(Machine.make({ state: State, transitions: { Good: GoodArm, Div: DivArm } })),
    ).toThrow(
      /^\[js\/metakit\.js\.lowerMachine@4\] Div, the write to n: the operator num\.div has no lowering$/,
    )

    // Ambiguous union mixing Option with a struct tagged Some or None is refused cleanly.
    const AmbiguousState = Schema.Struct({
      x: Schema.Union([Schema.Option(Schema.Int), Schema.TaggedStruct('None', {})]),
    })
    const ReadAmbiguous = Transition.make({
      state: AmbiguousState,
      input: EmptyInput,
      when: ({ state }) => Opt.isNone(state.x),
      apply: () => [],
    })
    expect(() => Compile.transition(ReadAmbiguous)).toThrow(
      /union mixing Option with a struct tagged Some or None/,
    )

    // Keyed list whose key field itself is an Option refuses the keyed op, not an unrelated arm.
    const OptKeyRow = Schema.Struct({ id: Schema.Option(Schema.String), qty: Schema.Int })
    const OptKeyState = Schema.Struct({
      rows: Arr.keyed(OptKeyRow, r => r.id),
      n: Schema.Int,
    })
    const UnrelatedArm = Transition.make({
      state: OptKeyState,
      input: EmptyInput,
      apply: ({ state }) => [Transition.set(state.n, Num.add(state.n, 1))],
    })
    const PatchOptKey = Transition.make({
      state: OptKeyState,
      input: Schema.Struct({ id: Schema.String }),
      apply: ({ state, input }) => [
        Transition.patch(state.rows, input.id, r => ({ qty: Num.add(r.qty, 1) })),
      ],
    })
    const AppendOptKey = Transition.make({
      state: OptKeyState,
      input: EmptyInput,
      apply: ({ state }) => [Transition.append(state.rows, { id: 'a', qty: 1 })],
    })
    expect(() => Compile.transition(UnrelatedArm)).not.toThrow()
    expect(() => Compile.transition(PatchOptKey)).toThrow(/keyed by an Option field/)
    expect(() => Compile.transition(AppendOptKey)).toThrow(/keyed by an Option field/)
  })

  it('agrees over seeded states with absent optionalKey(Option), nested Option structs, keyed rows, ByVariant, and states child start (H1, H2)', async () => {
    const OptRow = Schema.Struct({
      id: Schema.String,
      note: Schema.optionalKey(Schema.Option(Schema.String)),
    })
    const OptRows = Arr.keyed(OptRow, r => r.id)
    const InnerBox = Schema.Struct({ label: Schema.Option(Schema.String) })
    const RawBox = Schema.Struct({ label: Schema.NullOr(Schema.String) })
    const RawRow = Schema.Struct({ id: Schema.String, note: Schema.NullOr(Schema.String) })
    const ChildMachine = Machine.make({
      state: InnerBox,
      start: { label: Option.some('init') },
      transitions: {
        Clear: Transition.make({
          state: InnerBox,
          input: EmptyInput,
          apply: ({ state }) => [Transition.set(state.label, null)],
        }),
      },
    })
    const WideState = Schema.Struct({
      maybe: Schema.optionalKey(Schema.Option(Schema.String)),
      box: InnerBox,
      rows: OptRows,
      variant: Schema.Union([
        Schema.TaggedStruct('A', { shared: Schema.optionalKey(Schema.Option(Schema.String)) }),
        Schema.TaggedStruct('B', { shared: Schema.NullOr(Schema.String) }),
      ]),
    })
    const WideMachine = Machine.make({
      state: WideState,
      transitions: {
        SetMaybe: Transition.make({
          state: WideState,
          input: Schema.Struct({ val: Schema.NullOr(Schema.String) }),
          apply: ({ state, input }) => [Transition.set(state.maybe, input.val)],
        }),
        SetBoxRaw: Transition.make({
          state: WideState,
          input: Schema.Struct({ box: RawBox }),
          // @ts-expect-error raw nullable field held as Option by write hold plan
          apply: ({ state, input }) => [Transition.set(state.box, input.box)],
        }),
        SetRowsRaw: Transition.make({
          state: WideState,
          input: Schema.Struct({ rows: Schema.Array(RawRow) }),
          // @ts-expect-error raw rows held as Keyed with Option fields by write hold plan
          apply: ({ state, input }) => [Transition.set(state.rows, input.rows)],
        }),
        PatchRowMaybe: Transition.make({
          state: WideState,
          input: Schema.Struct({ id: Schema.String, note: Schema.NullOr(Schema.String) }),
          apply: ({ state, input }) => [
            Transition.patch(state.rows, input.id, () => ({ note: input.note })),
          ],
        }),
        SetShared: Transition.make({
          state: WideState,
          input: Schema.Struct({ v: Schema.NullOr(Schema.String) }),
          apply: ({ state, input }) => [
            Transition.set(
              Path.compose(
                state.variant,
                Path.make<(typeof WideState.Type)['variant'], string | null>(['shared']),
              ),
              input.v,
            ),
          ],
        }),
      },
    })
    const ParentStates = Machine.make({
      states: Machine.states({
        Idle: {},
        Active: { child: ChildMachine },
      }),
      start: ({ state }) => state.Idle(),
      transitions: ({ state, from }) => ({
        Enter: from(state.Idle).to(state.Active),
      }),
    })

    const compiledWide = Compile.machine(WideMachine)
    const { fn: loweredWide } = await printed(compiledWide)
    const compiledStates = Compile.machine(ParentStates)
    const { fn: loweredStates } = await printed(compiledStates)

    const encodeOptRow = Schema.encodeSync(Schema.toCodecJson(OptRow))
    const encodeWide = (s: typeof WideState.Type) =>
      Object.fromEntries(
        Object.keys(s).map(key => {
          if (key === 'maybe') return [key, encodeCouponWire(s.maybe!)]
          if (key === 'box') return [key, { label: encodeCouponWire(s.box.label) }]
          if (key === 'rows') return [key, s.rows.toArray().map(r => encodeOptRow(r))]
          const variant = s.variant
          return [
            key,
            variant._tag === 'A'
              ? Object.fromEntries(
                  Object.keys(variant).map(vk =>
                    vk === 'shared' ? [vk, encodeCouponWire(variant.shared!)] : [vk, variant._tag],
                  ),
                )
              : variant,
          ]
        }),
      )

    let cases = 0
    for (const seed of SEEDS) {
      const random = seeded(seed + 100)
      for (let step = 0; step < 40; step++) {
        const maybeMode = pick(random, ['absent', 'none', 'some'] as const)
        const varMode = pick(random, ['A-absent', 'A-none', 'A-some', 'B'] as const)
        const rowNoteMode = pick(random, ['absent', 'none', 'some'] as const)
        const rowInterp: typeof OptRow.Type =
          rowNoteMode === 'absent'
            ? { id: 'r1' }
            : { id: 'r1', note: rowNoteMode === 'none' ? Option.none() : Option.some('old') }
        const rowWire: Compile.Held<typeof OptRow.Type> =
          rowNoteMode === 'absent'
            ? { id: 'r1' }
            : {
                id: 'r1',
                note: rowNoteMode === 'none' ? { _tag: 'None' } : { _tag: 'Some', value: 'old' },
              }
        const boxLabel = optOf(random, () => pick(random, ['a', 'b']))
        const interpState: typeof WideState.Type = {
          ...(maybeMode === 'absent'
            ? {}
            : { maybe: maybeMode === 'none' ? Option.none() : Option.some('hi') }),
          box: { label: boxLabel },
          rows: Keyed.make(OptRows, [rowInterp]),
          variant:
            varMode === 'B'
              ? { _tag: 'B', shared: pick(random, [null, 'x']) }
              : varMode === 'A-absent'
                ? { _tag: 'A' }
                : {
                    _tag: 'A',
                    shared: varMode === 'A-none' ? Option.none() : Option.some('x'),
                  },
        }
        const wireState: Compile.Held<typeof WideState.Type> = {
          ...(maybeMode === 'absent'
            ? {}
            : {
                maybe: maybeMode === 'none' ? { _tag: 'None' } : { _tag: 'Some', value: 'hi' },
              }),
          box: { label: plainOpt(boxLabel) },
          rows: Lowered.keyed('id', [rowWire]),
          variant:
            varMode === 'B'
              ? {
                  _tag: 'B',
                  shared: interpState.variant._tag === 'B' ? interpState.variant.shared : null,
                }
              : varMode === 'A-absent'
                ? { _tag: 'A' }
                : {
                    _tag: 'A',
                    shared: varMode === 'A-none' ? { _tag: 'None' } : { _tag: 'Some', value: 'x' },
                  },
        }
        const tag = pick(random, [
          'SetMaybe',
          'SetBoxRaw',
          'SetRowsRaw',
          'PatchRowMaybe',
          'SetShared',
        ] as const)
        const val = pick(random, [null, 'hi', 'new'])
        const msg =
          tag === 'SetMaybe'
            ? ({ _tag: 'SetMaybe', input: { val } } as const)
            : tag === 'SetBoxRaw'
              ? ({ _tag: 'SetBoxRaw', input: { box: { label: val } } } as const)
              : tag === 'SetRowsRaw'
                ? ({
                    _tag: 'SetRowsRaw',
                    input: {
                      rows: [
                        { id: 'r1', note: val },
                        { id: 'r2', note: null },
                      ],
                    },
                  } as const)
                : tag === 'PatchRowMaybe'
                  ? ({ _tag: 'PatchRowMaybe', input: { id: 'r1', note: val } } as const)
                  : ({ _tag: 'SetShared', input: { v: val } } as const)
        assertAllAgree(
          loweredWide(wireState, msg),
          compiledWide(wireState, msg),
          Machine.dispatch(WideMachine, interpState, msg),
          wireState,
          interpState,
          encodeWide,
          `wide opt seed ${seed} step ${step} (${tag})`,
        )
        cases++
      }
    }
    expect(cases).toBe(SEEDS.length * 40)

    const s0 = Option.getOrThrow(ParentStates.start)
    const lowEnter = loweredStates(s0, { _tag: 'Enter', input: {} })
    const refEnter = compiledStates(s0, { _tag: 'Enter', input: {} })
    expect(refEnter.ok && refEnter.state).toEqual({
      _tag: 'Active',
      child: { label: Option.some('init') },
    })
    expect(lowEnter.ok && lowEnter.state).toEqual({
      _tag: 'Active',
      child: { label: { _tag: 'Some', value: 'init' } },
    })
  })
})
