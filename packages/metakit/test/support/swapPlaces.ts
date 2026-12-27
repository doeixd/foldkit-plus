/**
 * The places of the swap law (row 319 A, `support/swapLaw.ts`): a Schema and
 * stored values of it, among them values a read makes one. Which two are one
 * is asked of the kernel and never listed, so a change of what a read or the
 * kernel says is one shows here as a pair more or a pair less.
 */
import { BigDecimal, DateTime, Duration, Option, Schema } from 'effect'
import { Arr, Expr, Node, Path, Sets } from '@doeixd/metakit'
import { same } from '@doeixd/metakit/build'
import * as Keyed from '@doeixd/metakit/keyed'
import { show } from './holdLaw.js'

/** A place, and stored values its Schema admits. */
export interface SwapPlace {
  readonly name: string
  readonly schema: Schema.Codec<unknown>
  readonly values: ReadonlyArray<unknown>
  /** The pairs the kernel calls one, counted, so that a lost one is seen. */
  readonly pairs: number
  /**
   * The readers that give no value for any term or step over the place: a form a
   * page or a bundle does not carry, a step whose state cannot be copied, a judge
   * that cannot tell.
   */
  readonly silent: ReadonlyArray<string>
}

/** No bundle carries a Schema of these. */
const unloaded = ['term: Interpreter.load', 'step: loaded']
/** Nor does a page's step hold a state of one. */
const heldOnly = ['term: Interpreter.load', 'step: Compile.transition', 'step: loaded']
/** Nor does a page's step emit a term over one. */
const evaluated = ['term: Compile.transition', ...heldOnly]

const Row = Schema.Struct({ id: Schema.Int, note: Schema.Option(Schema.Int) })
const Rows = Arr.keyed(Row, row => row.id)
const one = { id: 1, note: Option.some(1) }
const two = { id: 2, note: Option.none<number>() }
const Held = Schema.Struct({ tags: Sets.of(Schema.String), a: Schema.Option(Schema.Int) })
const Pair = Schema.Struct({ a: Schema.Int, b: Schema.Int })

export const swapPlaces: ReadonlyArray<SwapPlace> = [
  {
    name: 'a set',
    schema: Sets.of(Schema.String),
    values: [new Set(['a', 'b']), new Set(['b', 'a']), new Set(['a'])],
    pairs: 1,
    silent: heldOnly,
  },
  {
    name: 'a set or a list',
    schema: Schema.Union([Sets.of(Schema.String), Schema.Array(Schema.String)]),
    values: [new Set(['b', 'a']), ['a', 'b'], ['b', 'a']],
    pairs: 1,
    silent: heldOnly,
  },
  {
    name: 'a keyed list',
    schema: Rows,
    values: [
      Keyed.make(Rows, [one, two]),
      Keyed.make(Rows, [two, one]).move(2, 1),
      Keyed.empty(Rows),
    ],
    pairs: 1,
    silent: heldOnly,
  },
  {
    name: 'a keyed list or its rows',
    schema: Schema.Union([Rows, Schema.Array(Row)]),
    values: [Keyed.make(Rows, [one, two]), [one, two], [two, one]],
    pairs: 1,
    silent: ['term: judge', ...heldOnly],
  },
  { name: 'text', schema: Schema.String, values: ['\uD800', '\uFFFD', 'a'], pairs: 1, silent: [] },
  { name: 'a number', schema: Schema.Number, values: [0, -0, 1], pairs: 1, silent: unloaded },
  {
    name: 'a record',
    schema: Pair,
    values: [
      { a: 1, b: 2 },
      { b: 2, a: 1 },
      // A read gives what its Schema declares, so this is the same record.
      { a: 1, b: 2, more: 3 },
    ],
    pairs: 3,
    silent: unloaded,
  },
  {
    name: 'a dictionary',
    schema: Schema.Record(Schema.String, Schema.Int),
    values: [{ a: 1, '\uFFFD': 2 }, { '\uD800': 2, a: 1 }, { a: 1 }],
    pairs: 1,
    silent: ['term: judge', ...evaluated],
  },
  {
    name: 'a record holding a set and an Option',
    schema: Held,
    values: [
      { tags: new Set(['a', 'b']), a: Option.some(1) },
      { a: Option.some(1), tags: new Set(['b', 'a']) },
      { tags: new Set<string>(), a: Option.none<number>() },
    ],
    pairs: 1,
    silent: heldOnly,
  },
  {
    name: 'a list of records holding a set',
    schema: Schema.Array(Held),
    values: [
      [{ tags: new Set(['a', 'b']), a: Option.none<number>() }],
      [{ tags: new Set(['b', 'a']), a: Option.none<number>() }],
      [],
    ],
    pairs: 1,
    silent: heldOnly,
  },
  {
    name: 'an Option or what it holds',
    schema: Schema.Union([Schema.Option(Schema.Int), Schema.NullOr(Schema.Int)]),
    values: [Option.some(1), 1, Option.none(), null],
    pairs: 2,
    silent: unloaded,
  },
  {
    name: 'an optional field',
    schema: Schema.Struct({ a: Schema.Int, c: Schema.optional(Schema.Int) }),
    values: [{ a: 1 }, { a: 1, c: undefined }, { a: 1, c: 2 }],
    pairs: 1,
    // A key left out of what a judge is told is not known to be anything.
    silent: ['term: judge', ...unloaded],
  },
  {
    name: 'anything',
    schema: Schema.Unknown,
    values: [
      new Set(['b', 'a']),
      ['a', 'b'],
      Option.some(1),
      { _tag: 'Some', value: 1 },
      { x: null },
      {},
    ],
    pairs: 1,
    silent: unloaded,
  },
  {
    name: 'a decimal',
    schema: Schema.BigDecimal,
    values: [BigDecimal.make(10n, 1), BigDecimal.make(1n, 0), BigDecimal.make(2n, 0)],
    pairs: 1,
    silent: evaluated,
  },
  {
    name: 'a duration',
    schema: Schema.Duration,
    values: [
      Duration.seconds(1),
      Duration.millis(1000),
      Duration.nanos(1000000000n),
      Duration.seconds(2),
    ],
    pairs: 3,
    silent: ['term: judge', 'step: Transition.step', ...evaluated],
  },
  {
    name: 'an instant',
    schema: Schema.DateTimeUtc,
    values: [DateTime.makeUnsafe(0), DateTime.makeUnsafe(new Date(0)), DateTime.makeUnsafe(1)],
    pairs: 1,
    silent: evaluated,
  },
]

/** The state a term over the place reads: the place alone, at `x`. */
export const stateOf = (place: SwapPlace): Schema.Codec<{ readonly x: unknown }> =>
  Schema.Struct({ x: place.schema })

/** What a read of the place gives of `stored`. */
export const readAt = (place: SwapPlace, stored: unknown): unknown => {
  const read = Path.forSchema(stateOf(place)).x
  const answer = Expr.evalResult(read, { x: stored })
  return answer._tag === 'Success' ? answer.success : answer.failure
}

/** Each two values of the place its Schema admits and its read makes one, by the kernel. */
export const pairsAt = (place: SwapPlace): ReadonlyArray<readonly [unknown, unknown]> => {
  const admitted = place.values.filter(Schema.is(place.schema))
  if (admitted.length !== place.values.length)
    throw new Error(`${place.name}: its Schema refuses ${show(place.values)}`)
  return admitted.flatMap((left, at) =>
    admitted.slice(at + 1).flatMap(right => {
      const [a, b] = [readAt(place, left), readAt(place, right)]
      return !Node.isRefusal(a) && !Node.isRefusal(b) && same(a, b) ? [[left, right] as const] : []
    }),
  )
}
