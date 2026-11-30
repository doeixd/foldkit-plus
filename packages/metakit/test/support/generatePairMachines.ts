/**
 * Reproducible machines for the pair readers' sweep over the writes the first
 * sweep does not draw: every list write (`append`, `insert`, `remove`,
 * `removeWhere`, `patch`, `patchWhere`, `include`, `exclude`, `move`), a
 * `combine` through declared operations, a constant and a conditional with a
 * constant branch, a list keyed by an `Option` field, and arms lifted over a
 * list's elements by `Machine.each`. Each arm names the shapes it was drawn
 * with, so the sweep can count what it exercised.
 */
import { Bool, Eq, Expr, Num, Ord, Path, Str, Transition } from '@doeixd/metakit'
import type { NoSupplied, PathAccessor } from '@doeixd/metakit'
import { checkOperation } from '@doeixd/metakit/conformance'
import * as Machine from '@doeixd/metakit/machine'
import { Text } from '@doeixd/metakit/domain'
import * as Operation from '@doeixd/metakit/operation'
import { Option, Schema } from 'effect'
import { randomOf, Small, type Random } from './generateTransitions.js'
import { shapes as row78, type Shape as Row78Shape } from './shapes.js'

const MAX = Number.MAX_SAFE_INTEGER
const Flags = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 0x7fff_ffff }))
const Long = Schema.String.check(Schema.isMinLength(2))

const flagsOr = Operation.define({
  id: 'pairs.or',
  version: 1,
  args: [Flags, Flags],
  returns: Flags,
  nulls: 'strict',
  claims: { commutative: true, associative: true, idempotent: true },
})
const flagsXor = Operation.define({
  id: 'pairs.xor',
  version: 1,
  args: [Flags, Flags],
  returns: Flags,
  nulls: 'strict',
  claims: { commutative: true, associative: true },
})
const flagsMax = Operation.define({
  id: 'pairs.max',
  version: 1,
  args: [Flags, Flags],
  returns: Flags,
  nulls: 'strict',
  claims: { commutative: true, associative: true, idempotent: true },
})
const flagsAndNot = Operation.define({
  id: 'pairs.andNot',
  version: 1,
  args: [Flags, Flags],
  returns: Flags,
  nulls: 'strict',
})
// Claims all three and keeps none: verification refuses them, so no reader may apply them.
const flagsLying = Operation.define({
  id: 'pairs.lying',
  version: 1,
  args: [Flags, Flags],
  returns: Flags,
  nulls: 'strict',
  claims: { commutative: true, associative: true, idempotent: true },
})

const foreign = Operation.implementations(
  'pairs-conformance',
  Operation.implement(flagsOr, (a, b) => a | b),
  Operation.implement(flagsXor, (a, b) => a ^ b),
  Operation.implement(flagsMax, (a, b) => Math.max(a, b)),
  Operation.implement(flagsAndNot, (a, b) => a & ~b),
  Operation.implement(flagsLying, (a, b) => Math.max(0, Math.min(0x7fff_ffff, 2 * a - b))),
)

/** What the readers are asked under and the steps run with: each claim applied only where `checkOperation` showed it. */
export const readerOptions = {
  foreign,
  rewritePolicy: Expr.RewritePolicy.verified(
    [flagsOr, flagsXor, flagsMax, flagsAndNot, flagsLying].flatMap(
      op => checkOperation(op, foreign).evidence,
    ),
  ),
}

const operations = [flagsOr, flagsXor, flagsMax, flagsAndNot, flagsLying]

/** The Schemas of one machine: the element fields `v` and `w`, and the numbers of `nums`, drawn. */
const schemasOf = (v: Schema.Codec<number>, w: Schema.Codec<string>, num: Schema.Codec<number>) => {
  const Row = Schema.Struct({
    id: Schema.String,
    k: Schema.Option(Schema.String),
    v,
    w,
    b: Schema.Boolean,
  })
  const State = Schema.Struct({
    n: Schema.Int,
    flags: Flags,
    tags: Schema.Array(Schema.String),
    nums: Schema.Array(num),
    // A set of both kinds: an include of `1` and of `'1'` refuses whichever meets the other kind.
    mixed: Schema.Array(Schema.Union([Schema.Int, Schema.String])),
    rows: Schema.Array(Row),
  })
  return { Row, State }
}

type Schemas = ReturnType<typeof schemasOf>
export type ListState = Schemas['State']['Type']
type Row = Schemas['Row']['Type']

const ChildInput = Schema.Struct({ i: Schema.Int, s: Schema.String })
const InputSchema = Schema.Struct({ i: Schema.Int, s: Schema.String, id: Schema.String })
export type ListInput = typeof InputSchema.Type

type Paths = Transition.TransitionPaths<ListState, ListInput, NoSupplied>
type Env = Transition.TransitionEnv<ListState, ListInput, NoSupplied>
type Write = Transition.WriteEquation<ListState, ListInput, unknown, NoSupplied>

/** A shape the sweep counts: a way of writing it is held to, or a form of value. */
export type Shape =
  | 'append'
  | 'insert'
  | 'remove'
  | 'removeWhere'
  | 'patch'
  | 'patchWhere'
  | 'include'
  | 'exclude'
  | 'move'
  | 'combine'
  | 'constant'
  | 'conditional-constant'
  | 'option-key'
  | 'each'

export const shapes: ReadonlyArray<Shape> = [
  'append',
  'insert',
  'remove',
  'removeWhere',
  'patch',
  'patchWhere',
  'include',
  'exclude',
  'move',
  'combine',
  'constant',
  'conditional-constant',
  'option-key',
  'each',
]

export interface ListArm {
  readonly tag: string
  readonly transition: Transition.Transition<ListState, ListInput, unknown, NoSupplied>
  readonly shapes: ReadonlySet<Shape>
}

const machineOf = (State: Schemas['State'], arms: ReadonlyArray<ListArm>) =>
  Machine.make({
    state: State,
    transitions: Object.fromEntries(arms.map(arm => [arm.tag, arm.transition])),
  })

export interface ListMachine {
  readonly index: number
  readonly machine: ReturnType<typeof machineOf>
  readonly arms: ReadonlyArray<ListArm>
  readonly label: string
  readonly states: ReadonlyArray<ListState>
  readonly inputs: ReadonlyArray<ListInput>
  /** Row 78's shapes its arms drew. */
  readonly row78: ReadonlySet<Row78Shape>
}

const ids = ['a', 'b', 'c']
/**
 * Texts an element's `w` is set to: one holds a NUL, which a later comparison
 * of `w` refuses (row 78's shape `refusedReadBack`).
 */
const refusedReadBack: ReadonlyArray<string> = row78.refusedReadBack.values
const wConstants = ['', 'ab', 'abc', refusedReadBack[0]!]

/** Row 78's shapes the list machine being drawn holds; drawing is synchronous. */
let drawn78 = new Set<Row78Shape>()
const texts = ['', 'a', 'ab', 'b', 'abc', 'a\u0000b', '🚀']
const numbers = [0, -0, 1, 2, 3, 7, -1, 0.5, MAX, -MAX]
const integers = [0, 1, 2, 3, 7, -1, 0x7fff_ffff, MAX]

/** A value drawn as a constant, a conditional with a constant branch, or `other`; `noted` records which. */
const valueOf = <A extends string | number | null>(
  { random, pick }: Random,
  $: Paths,
  constants: ReadonlyArray<A>,
  other: () => Expr.Expr<Env, A>,
  noted: Set<Shape>,
): Expr.Expr<Env, A> => {
  const draw = random()
  if (draw < 0.35) {
    noted.add('constant')
    return Expr.lit(pick(constants))
  }
  if (draw < 0.6) {
    noted.add('conditional-constant')
    const test = pick([
      Ord.gt($.input.i, pick([0, 2])),
      Ord.lt($.state.n, 1),
      Eq.equals($.input.s, 'a'),
    ])
    const [constant, rest] = [Expr.lit(pick(constants)), other()]
    return random() < 0.5
      ? Expr.when(test, { then: constant, else: rest })
      : Expr.when(test, { then: rest, else: constant })
  }
  return other()
}

type Target = 'n' | 'flags' | 'tags' | 'nums' | 'mixed' | 'rows'
const targets: ReadonlyArray<Target> = ['n', 'flags', 'tags', 'nums', 'mixed', 'rows', 'rows']

const rowWays = [
  'append',
  'insert',
  'remove',
  'removeWhere',
  'patch',
  'patchWhere',
  'move',
] as const
type RowWay = (typeof rowWays)[number]

/** The pairs of list ways a write rule can call commuting, drawn more often than chance would. */
const rulePairs: ReadonlyArray<ReadonlyArray<RowWay>> = [
  ['removeWhere', 'removeWhere'],
  ['remove', 'removeWhere'],
  ['patch', 'removeWhere'],
  ['patch', 'removeWhere'],
  ['patch', 'remove'],
  ['patchWhere', 'removeWhere'],
  ['patchWhere', 'remove'],
  ['patch', 'patch'],
  ['patch', 'patchWhere'],
  ['patchWhere', 'patchWhere'],
]

const writeOf = (
  random: Random,
  $: Paths,
  target: Target,
  noted: Set<Shape>,
  focus: ReadonlyArray<RowWay>,
): Write => {
  const { pick } = random
  const number = () => valueOf(random, $, integers, () => $.input.i, noted)
  const text = () => valueOf(random, $, texts, () => $.input.s, noted)
  switch (target) {
    case 'n':
      return random.random() < 0.5
        ? Transition.set($.state.n, number())
        : Transition.add($.state.n, pick([() => $.input.i, () => Expr.lit(1)])())
    case 'flags':
      noted.add('combine')
      return Transition.combine($.state.flags, pick(operations), number())
    case 'tags': {
      const way = pick(['include', 'exclude'] as const)
      noted.add(way)
      return way === 'include'
        ? Transition.include($.state.tags, text())
        : Transition.exclude($.state.tags, text())
    }
    case 'nums': {
      const way = pick(['include', 'exclude'] as const)
      noted.add(way)
      const value = valueOf(random, $, numbers, () => $.input.i, noted)
      return way === 'include'
        ? Transition.include($.state.nums, value)
        : Transition.exclude($.state.nums, value)
    }
    case 'mixed': {
      const way = pick(['include', 'exclude'] as const)
      noted.add(way)
      const value = valueOf<number | string>(
        random,
        $,
        [1, 2, '1', '2', 'a'],
        () => pick<Expr.Expr<Env, number | string>>([$.input.i, $.input.s]),
        noted,
      )
      return way === 'include'
        ? Transition.include($.state.mixed, value)
        : Transition.exclude($.state.mixed, value)
    }
    case 'rows':
      return rowWriteOf(random, $, noted, focus)
  }
}

const rowWriteOf = (
  random: Random,
  $: Paths,
  noted: Set<Shape>,
  focus: ReadonlyArray<RowWay>,
): Write => {
  const { pick } = random
  const rows = $.state.rows
  const id = () => valueOf(random, $, ids, () => $.input.id, noted)
  // A key held in an `Option` field compares by its value; null meets an element whose key is none.
  const optionKey = () => valueOf<string | null>(random, $, [...ids, null], () => $.input.s, noted)
  const element = () => ({
    id: id(),
    k: valueOf<string | null>(random, $, ['a', 'b', null], () => $.input.s, noted),
    v: valueOf(random, $, [0, 1, 7, 11], () => $.input.i, noted),
    w: valueOf(random, $, wConstants, () => $.input.s, noted),
    b: Expr.lit(random.random() < 0.5),
  })
  // Keyed by text (`id`), by an `Option` of text (`k`), or by a number no comparison refuses (`v`).
  const keyDraw = random.random()
  const byOption = keyDraw < 0.4
  const byNumber = keyDraw >= 0.75
  if (byOption) noted.add('option-key')
  const numberKey = () => valueOf(random, $, [0, 1, 7], () => $.input.i, noted)
  // Most list writes of a machine take one of the two ways it focuses on, so each pair of ways meets often.
  const way = random.random() < 0.7 ? pick(focus) : pick(rowWays)
  noted.add(way)
  // A test of `v` refuses no element; one of text may meet a NUL and refuse.
  const test = (each: PathAccessor<unknown, Row>) =>
    pick([
      () => Ord.gt(each.v, pick([0, 1, 5])),
      () => Ord.lt(each.v, pick([1, 7])),
      () => Eq.equals(each.w, $.input.s),
      () => Eq.is(each.id, $.input.id),
      () => Eq.is(each.k, pick<string | null>(['a', null])),
      () => Str.startsWith(each.w, 'a'),
    ])()
  const patchOf = (each: PathAccessor<unknown, Row>) =>
    pick([
      () => ({ v: valueOf(random, $, [0, 1, 7, 11], () => $.input.i, noted) }),
      () => ({ v: Expr.lit(pick([0, 1, 7])) }),
      () => ({ v: Num.add(each.v, 1) }),
      // Refuses no element, so only the rule that a set reads no field it sets keeps it from being called idempotent.
      () => ({ v: Num.neg(each.v) }),
      () => ({ w: valueOf(random, $, wConstants, () => $.input.s, noted) }),
      () => ({ w: Expr.lit(pick(wConstants)) }),
      () => ({ w: Str.concat(each.w, 'a') }),
      () => ({ v: Expr.lit(pick([0, 3])), w: each.w }),
    ])()
  switch (way) {
    case 'append':
      return Transition.append(rows, element())
    case 'insert':
      return byOption
        ? Transition.insert(rows, element(), { key: each => each.k })
        : Transition.insert(rows, element())
    case 'remove':
      return byOption
        ? Transition.remove(rows, optionKey(), { key: each => each.k })
        : byNumber
          ? Transition.remove(rows, numberKey(), { key: each => each.v })
          : Transition.remove(rows, id())
    case 'removeWhere':
      return Transition.removeWhere(rows, test)
    case 'patch':
      return byOption
        ? Transition.patch(rows, optionKey(), patchOf, { key: each => each.k })
        : byNumber
          ? Transition.patch(rows, numberKey(), patchOf, { key: each => each.v })
          : Transition.patch(rows, id(), patchOf)
    case 'patchWhere':
      return Transition.patchWhere(rows, test, patchOf)
    case 'move': {
      const to = valueOf(random, $, [0, 1, 9, -1], () => $.input.i, noted)
      return byOption
        ? Transition.move(rows, optionKey(), to, { key: each => each.k })
        : byNumber
          ? Transition.move(rows, numberKey(), to, { key: each => each.v })
          : Transition.move(rows, id(), to)
    }
  }
}

/**
 * A list write of the shapes whose rules turn on refusal: a test of `v` (no
 * element refuses it) or a key held as text (an element whose key holds a NUL
 * refuses it), setting a constant or a field from itself. Two of these meet
 * often enough to show a rule that ignores what an element may refuse.
 */
const steadyRowWriteOf = ({ random, pick }: Random, $: Paths, noted: Set<Shape>): Write => {
  const rows = $.state.rows
  const bound = pick([0, 1, 5])
  const set = (each: PathAccessor<unknown, Row>) =>
    pick([
      () => ({ v: Expr.lit(pick([0, 1, 7])) }),
      () => ({ w: Expr.lit(pick(wConstants)) }),
      () => ({ v: Num.neg(each.v) }),
      () => ({ w: Str.concat(each.w, 'a') }),
      // A toggle refuses nothing, so only the rule that a set reads no field it sets calls it not idempotent.
      () => ({ b: Bool.not(each.b) }),
    ])()
  const way = pick([
    'patchWhere',
    'patchByText',
    'patchByOption',
    'patchByNumber',
    'removeWhere',
    'removeByNumber',
    'removeByOption',
    'readBack',
  ] as const)
  noted.add('constant')
  switch (way) {
    case 'readBack': {
      // A literal evaluation refuses to read back, set into the field the write selects by:
      // its test, or its key. A second run reads it there.
      drawn78.add(row78.refusedReadBack)
      const written = Expr.lit(pick(refusedReadBack))
      if (random() < 0.5) {
        noted.add('patchWhere')
        return Transition.patchWhere(
          rows,
          each => Eq.is(each.w, $.input.s),
          () => ({ w: written }),
        )
      }
      noted.add('patch')
      return Transition.patch(rows, $.input.s, () => ({ w: written }), { key: each => each.w })
    }
    case 'patchWhere':
      noted.add('patchWhere')
      // A negated `v` still below the bound is negated back; a `w` set to text with a NUL refuses the next comparison.
      return pick([
        () => Transition.patchWhere(rows, each => Ord.gt(each.v, bound), set),
        () =>
          Transition.patchWhere(
            rows,
            each => Ord.lt(each.v, pick([5, 8])),
            each => ({ b: Bool.not(each.b) }),
          ),
        () => {
          // The test reads `w`, which the write may set to text evaluation refuses to read back.
          const written = pick(wConstants)
          if (refusedReadBack.includes(written)) drawn78.add(row78.refusedReadBack)
          return Transition.patchWhere(
            rows,
            each => Eq.equals(each.w, pick(['ab', 'abc'])),
            () => ({ w: Expr.lit(written) }),
          )
        },
      ])()
    case 'patchByText':
      noted.add('patch')
      return Transition.patch(rows, pick(ids), set)
    case 'patchByOption':
      noted.add('patch').add('option-key')
      return Transition.patch(rows, pick(['a', 'b']), set, { key: each => each.k })
    case 'patchByNumber':
      noted.add('patch')
      return Transition.patch(rows, pick([0, 1, 7]), set, { key: each => each.v })
    case 'removeWhere':
      noted.add('removeWhere')
      return Transition.removeWhere(rows, each => Ord.gt(each.v, bound))
    case 'removeByNumber':
      noted.add('remove')
      return Transition.remove(rows, pick([0, 1, 7]), { key: each => each.v })
    case 'removeByOption':
      noted.add('remove').add('option-key')
      return Transition.remove(rows, pick(['a', 'b']), { key: each => each.k })
  }
}

const guardOf = ({ random, pick }: Random, $: Paths) =>
  random() < 0.5
    ? Expr.lit(true)
    : pick([
        () => Ord.gt($.state.n, pick([0, 1])),
        () => Ord.lt($.input.i, pick([1, 5])),
        () => Eq.equals($.input.s, pick(['', 'a'])),
        () => Ord.gt($.state.flags, 2),
      ])()

/** One child transition over an element, for `Machine.each`: a constant, a conditional or an add. */
const childOf = (random: Random, Row: Schemas['Row']) => {
  const { pick } = random
  return pick([
    () =>
      Transition.make({
        state: Row,
        input: ChildInput,
        apply: $ => [Transition.set($.state.v, Expr.lit(pick([0, 1, 11])))],
      }),
    () =>
      Transition.make({
        state: Row,
        input: ChildInput,
        when: $ => Ord.gt($.state.v, pick([0, 1])),
        apply: $ => [Transition.set($.state.w, Expr.lit(pick(['', 'ab'])))],
      }),
    // Its guard reads what it writes: a second run is refused.
    () =>
      Transition.make({
        state: Row,
        input: ChildInput,
        when: $ => Ord.gt($.state.v, 0),
        apply: $ => [Transition.set($.state.v, Expr.lit(pick([0, 1])))],
      }),
    () =>
      Transition.make({
        state: Row,
        input: ChildInput,
        apply: $ => [
          Transition.set(
            $.state.w,
            Expr.when(Ord.gt($.input.i, 0), { then: 'ab', else: $.input.s }),
          ),
        ],
      }),
    () =>
      Transition.make({
        state: Row,
        input: ChildInput,
        apply: $ => [Transition.add($.state.v, $.input.i)],
      }),
  ])()
}

/** Sorted or not, with duplicates or not: `include` and `exclude` take any list. */
const setOf = <A>({ random, pick }: Random, pool: ReadonlyArray<A>): ReadonlyArray<A> =>
  Array.from({ length: pick([0, 1, 2, 3]) }, () => pick(pool))

const statesOf = (random: Random, State: Schemas['State'], count: number) => {
  const { pick } = random
  const draw = (): ListState => ({
    n: pick([0, 1, 2, -1, MAX]),
    flags: pick([0, 1, 2, 3, 5, 0x7fff_ffff]),
    tags: setOf(random, texts),
    nums: setOf(random, numbers),
    mixed: setOf<number | string>(random, [1, 2, '1', 'a']),
    rows: Array.from({ length: pick([0, 1, 2, 3, 4]) }, (_, n) => ({
      id: pick([...ids, 'a\u0000b']),
      k: random.random() < 0.3 ? Option.none() : Option.some(pick(['a', 'b', 'a\u0000b'])),
      v: pick([0, 1, 7, 11, n]),
      w: pick(['', 'a', 'ab', 'abc', 'a\u0000b']),
      b: random.random() < 0.5,
    })),
  })
  return Array.from({ length: count }, draw).filter(Schema.is(State))
}

const inputsOf = ({ pick }: Random, count: number): ReadonlyArray<ListInput> =>
  Array.from({ length: count }, () => ({
    i: pick([0, 1, 2, 3, -1, 7, MAX]),
    s: pick(texts),
    id: pick(ids),
  }))

/**
 * `count` machines drawn by `seed`, each of two to four arms of one or two
 * writes on different fields (most on the one or two fields the machine
 * focuses on; one in three of combines alone, one in three of
 * `steadyRowWriteOf`'s writes alone),
 * and now and then one or two arms lifted by
 * `Machine.each` over `rows`.
 */
export const generateListMachines = (seed: number, count: number): ReadonlyArray<ListMachine> => {
  const random = randomOf(seed)
  const { pick } = random
  return Array.from({ length: count }, (_, index) => {
    const { Row, State } = schemasOf(
      pick([Schema.Int, Small]),
      // Text refuses a NUL, so a write's selection over it cannot refuse until a write puts one there.
      pick<Schema.Codec<string>>([Schema.String, Long, Text.schema]),
      pick([Schema.Int, Schema.Finite]),
    )
    // Most arms of a machine write one or two fields, so the write rules meet often.
    const focus: ReadonlyArray<Target> =
      random.random() < 0.45 ? ['rows'] : [pick(targets), pick(targets)]
    const ways = random.random() < 0.75 ? pick(rulePairs) : [pick(rowWays), pick(rowWays)]
    // Of every three machines, one is unguarded combines of one total and one unguarded list
    // writes of the shapes whose rules turn on refusal, so their rules meet often.
    const kind = index % 3
    drawn78 = new Set()
    const held78: ReadonlySet<Row78Shape> = drawn78
    const own = Array.from({ length: pick([2, 3, 4]) }, (_, n): ListArm => {
      const noted = new Set<Shape>()
      if (kind === 1) {
        const transition = Transition.make({
          state: State,
          input: InputSchema,
          apply: $ => [writeOf(random, $, 'flags', noted, ways)],
        })
        return { tag: `a${n}`, transition, shapes: noted }
      }
      if (kind === 2) {
        const transition = Transition.make({
          state: State,
          input: InputSchema,
          apply: $ => [steadyRowWriteOf(random, $, noted)],
        })
        return { tag: `a${n}`, transition, shapes: noted }
      }
      const first = random.random() < 0.8 ? pick(focus) : pick(targets)
      const written =
        random.random() < 0.3 ? [first, pick(targets.filter(t => t !== first))] : [first]
      const transition = Transition.make({
        state: State,
        input: InputSchema,
        when: $ => guardOf(random, $),
        apply: $ => written.map(target => writeOf(random, $, target, noted, ways)),
      })
      return { tag: `a${n}`, transition, shapes: noted }
    })
    const lifted =
      random.random() < 0.4
        ? Object.entries(
            Machine.each(
              Path.from(State).rows,
              each => each.id,
              Machine.make({
                state: Row,
                transitions: Object.fromEntries(
                  Array.from({ length: pick([1, 2]) }, (_, n) => [`e${n}`, childOf(random, Row)]),
                ),
              }),
            ).transitions,
          ).map(([tag, transition]): ListArm => ({
            tag,
            transition,
            shapes: new Set<Shape>(['each']),
          }))
        : []
    const arms = [...own, ...lifted]
    const machine = machineOf(State, arms)
    const label = [
      `#${index}`,
      ...arms.flatMap(({ tag, transition }) => [
        `${tag}: when ${Expr.show(transition.when)}`,
        ...transition.writes.map(
          write => `  ${write.target.join('.')} := ${Expr.show(write.value)}`,
        ),
      ]),
    ].join('\n')
    return {
      index,
      machine,
      arms,
      label,
      states: statesOf(random, State, 24),
      inputs: inputsOf(random, 12),
      row78: held78,
    }
  })
}
