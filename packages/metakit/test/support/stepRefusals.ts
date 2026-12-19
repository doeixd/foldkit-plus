/**
 * Steps that refuse at two stages at once, for holding every reader of a
 * step to `docs/semantics.md` §6's order. A piece refuses at one stage (or,
 * written as one write, at two of a write's checks); `pairs` joins every two
 * pieces that fit in one transition and gives the stage §6 says refuses
 * first. The order below is the test's own reading of §6, not the kernel's,
 * so a reader that follows a reordered kernel disagrees with it.
 */
import { Option, Schema } from 'effect'
import { Arr, Num, Path, Transition } from '@doeixd/metakit'
import type { ExprInput } from '@doeixd/metakit/build'
import * as Keyed from '../../src/keyed.js'
import * as Lowered from '../../src/lowered.js'

/** A step's stages, and a write's checks, in the order §6 lists them. */
export const semantics6 = [
  'Input',
  'Supplied',
  'Guard',
  'WriteValues',
  'EmitValues',
  'Writes',
] as const
export const semantics6Write = ['Variant', 'Hold', 'InsideOption', 'MissingParent'] as const

export type Stage = (typeof semantics6)[number]
export type WriteCheck = (typeof semantics6Write)[number]
/** Where a step refused, in the terms of §6. */
export type Label = Exclude<Stage, 'Writes'> | WriteCheck

const Item = Schema.Struct({ k: Schema.String })
const Items = Arr.keyed(Item, item => item.k)
const Inner = Schema.Struct({
  v: Schema.Int,
  w: Schema.NullOr(Schema.Struct({ y: Schema.Int })),
  items: Items,
})
const Shape = Schema.Union([
  Schema.TaggedStruct('A', { a: Schema.Int, items: Items }),
  Schema.TaggedStruct('B', { b: Schema.Int }),
])
export const Row = Schema.Struct({
  id: Schema.String,
  n: Schema.Int,
  big: Schema.Int,
  zero: Schema.Int,
  sub: Schema.NullOr(Schema.Struct({ a: Schema.Int, items: Items })),
  opt: Schema.Option(Inner),
  rows: Items,
  shape: Shape,
})
export type Row = typeof Row.Type
export const Rows = Arr.keyed(Row, row => row.id)
export const Input = Schema.Struct({ d: Schema.Int })
const supplied = { t: Schema.Int }

type Supplied = { readonly t: number }
type Env = Transition.TransitionEnv<Row, typeof Input.Type, Supplied>
type Paths = Transition.TransitionPaths<Row, typeof Input.Type, Supplied>
type Write = Transition.WriteEquation<Row, typeof Input.Type, unknown, Supplied>

/** The state as plain data: `opt` none or the fields it holds, lists as their rows. */
interface Plain {
  readonly sub: { readonly a: number } | null
  readonly opt: { readonly v: number; readonly w: { readonly y: number } | null } | null
}

interface Piece {
  readonly name: string
  /** Where it refuses: one label, or two where one write meets two checks. */
  readonly labels: ReadonlyArray<Label>
  readonly input?: { readonly d: number }
  readonly supplied?: { readonly t: number }
  readonly state?: Partial<Plain>
  readonly when?: (paths: Paths) => ExprInput<Env, boolean | null>
  readonly writes?: (paths: Paths) => ReadonlyArray<Write>
  readonly emits?: (paths: Paths) => ReadonlyArray<Transition.Emitted<Env, unknown>>
}

const MAX = Number.MAX_SAFE_INTEGER
const shapeItems = Path.make<Env, ReadonlyArray<{ readonly k: string }>>([
  'state',
  'shape',
  'items',
])
const dup = [{ k: 'd' }, { k: 'd' }]

export const pieces: ReadonlyArray<Piece> = [
  { name: 'input', labels: ['Input'], input: { d: 0.5 } },
  { name: 'supplied', labels: ['Supplied'], supplied: { t: 0.5 } },
  { name: 'guard false', labels: ['Guard'], when: ({ state }) => Num.lt(state.n, 0) },
  {
    name: 'guard refused',
    labels: ['Guard'],
    when: ({ state }) => Num.gt(Num.add(state.big, 1), 0),
  },
  {
    name: 'write value',
    labels: ['WriteValues'],
    writes: ({ state }) => [Transition.set(state.n, Num.add(state.big, 1))],
  },
  {
    name: 'emit value',
    labels: ['EmitValues'],
    // Refused by `num.sub`, where the write value's is refused by `num.add`.
    emits: ({ state }) => [Transition.emit('E', { v: Num.sub(Num.neg(state.big), 2) })],
  },
  {
    name: 'variant',
    labels: ['Variant'],
    writes: () => [
      // @ts-expect-error a field of variant `A` only: no typed path reaches it
      Transition.set(Path.make<Env, number>(['state', 'shape', 'a']), 1),
    ],
  },
  { name: 'hold', labels: ['Hold'], writes: ({ state }) => [Transition.set(state.rows, dup)] },
  {
    name: 'inside option',
    labels: ['InsideOption'],
    state: { opt: { v: 1, w: { y: 1 } } },
    writes: ({ state }) => [Transition.set(state.opt.v, 2)],
  },
  {
    name: 'missing parent',
    labels: ['MissingParent'],
    state: { sub: null },
    writes: ({ state }) => [Transition.set(state.sub.a, 2)],
  },
  {
    name: 'variant and hold, one write',
    labels: ['Variant', 'Hold'],
    writes: () => [
      // @ts-expect-error a field of variant `A` only: no typed path reaches it
      Transition.set(shapeItems, dup),
    ],
  },
  {
    // A write inside an Option holds nothing, so no write meets both of those checks.
    name: 'hold and missing parent, one write',
    labels: ['Hold', 'MissingParent'],
    state: { sub: null },
    writes: ({ state }) => [Transition.set(state.sub.items, dup)],
  },
  {
    name: 'inside option and missing parent, one write',
    labels: ['InsideOption', 'MissingParent'],
    state: { opt: { v: 1, w: null } },
    writes: ({ state }) => [Transition.set(state.opt.w.y, 2)],
  },
]

/** One generated step: the transition, what it is run on, and where §6 says it refuses. */
export interface Case {
  readonly name: string
  readonly transition: Transition.Transition<Row, typeof Input.Type, unknown, Supplied>
  readonly plain: Plain
  readonly input: { readonly d: number }
  readonly supplied: Supplied
  readonly expected: Label
}

const writeLabel = (label: Label): label is WriteCheck =>
  (semantics6Write as ReadonlyArray<Label>).includes(label)

/** The §6 rank of refusing at `label` in the `write`th write. */
const rank = (label: Label, write: number): ReadonlyArray<number> =>
  writeLabel(label)
    ? [semantics6.indexOf('Writes'), write, semantics6Write.indexOf(label)]
    : [semantics6.indexOf(label), 0, 0]

const before = (a: ReadonlyArray<number>, b: ReadonlyArray<number>): boolean => {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i]! < b[i]!
  return false
}

const clash = (a: Piece, b: Piece): boolean =>
  (a.when !== undefined && b.when !== undefined) ||
  (a.input !== undefined && b.input !== undefined) ||
  Object.keys(a.state ?? {}).some(key => Object.hasOwn(b.state ?? {}, key))

/** Every ordered pair of pieces that fit one transition, with the first refusal §6 gives. */
export const pairs: ReadonlyArray<Case> = pieces.flatMap(first =>
  pieces.flatMap((second): ReadonlyArray<Case> => {
    if (first === second || clash(first, second)) return []
    const both = [first, second]
    const when = both.find(piece => piece.when !== undefined)?.when
    const transition = Transition.make({
      state: Row,
      input: Input,
      supplied,
      ...(when === undefined ? {} : { when }),
      apply: paths => both.flatMap(piece => piece.writes?.(paths) ?? []),
      emits: paths => both.flatMap(piece => piece.emits?.(paths) ?? []),
    })
    // A write-level piece makes one write; the writes are listed in piece order.
    let writeIndex = -1
    const refusals = both.flatMap(piece => {
      if (piece.writes !== undefined) writeIndex++
      return piece.labels.map(label => ({ label, at: rank(label, writeIndex) }))
    })
    const expected = refusals.reduce((best, each) => (before(each.at, best.at) ? each : best))
    return [
      {
        name: `${first.name} + ${second.name}`,
        transition,
        plain: {
          sub: { a: 1 },
          opt: null,
          ...first.state,
          ...second.state,
        },
        input: first.input ?? second.input ?? { d: 1 },
        supplied: first.supplied ?? second.supplied ?? { t: 1 },
        expected: expected.label,
      },
    ]
  }),
)

/** The state `plain` describes, as the step holds it. */
export const stateOf = (plain: Plain): Row => ({
  id: 'r1',
  n: 1,
  big: MAX,
  zero: 0,
  sub: plain.sub === null ? null : { ...plain.sub, items: Keyed.make(Items, []) },
  opt:
    plain.opt === null
      ? Option.none()
      : Option.some({ ...plain.opt, items: Keyed.make(Items, []) }),
  rows: Keyed.make(Items, []),
  shape: { _tag: 'B', b: 1 },
})

/** The state `plain` describes, as a page holds it: Options plain, keyed lists as tables. */
export const heldStateOf = (plain: Plain) => ({
  id: 'r1',
  n: 1,
  big: MAX,
  zero: 0,
  sub: plain.sub === null ? null : { ...plain.sub, items: Lowered.keyed('k', []) },
  opt:
    plain.opt === null
      ? { _tag: 'None' }
      : { _tag: 'Some', value: { ...plain.opt, items: Lowered.keyed('k', []) } },
  rows: Lowered.keyed('k', []),
  shape: { _tag: 'B', b: 1 },
})

/** A refusal as plain data, from `Transition.Refused`'s `why` or a lowered step's. */
export interface Why {
  readonly _tag: string
  readonly refusal?: { readonly reason: string; readonly at: string }
  readonly target?: ReadonlyArray<string>
  readonly detail?: string
}

/** What a reader's answer says about where it refused: tag, refusal reason, target and detail. */
export const outcomeOf = (why: Why) => ({
  _tag: why._tag,
  ...(why.refusal === undefined ? {} : { reason: why.refusal.reason, at: why.refusal.at }),
  ...(why.target === undefined ? {} : { target: [...why.target], detail: why.detail }),
})

/** The §6 stage a refusal comes from, read off the refusal alone. */
export const labelOf = (why: Why): Label | 'unknown' => {
  switch (why._tag) {
    case 'Input':
    case 'Supplied':
      return why._tag
    case 'Guard':
    case 'GuardRefused':
      return 'Guard'
    case 'Evaluation':
      if (why.refusal?.reason === 'duplicate-key') return 'Hold'
      if (why.refusal?.at === 'num.add') return 'WriteValues'
      if (why.refusal?.at === 'num.sub') return 'EmitValues'
      return 'unknown'
    case 'Unwritable':
      if (why.detail?.includes('variant')) return 'Variant'
      if (why.detail?.includes('inside the Option')) return 'InsideOption'
      if (why.detail?.includes('holds no value')) return 'MissingParent'
      return 'unknown'
    default:
      return 'unknown'
  }
}

/** Every label §6 names, each of which the cases must reach. */
export const labels: ReadonlyArray<Label> = [
  ...semantics6.filter((stage): stage is Exclude<Stage, 'Writes'> => stage !== 'Writes'),
  ...semantics6Write,
]
