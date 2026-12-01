import { Arr, Bool, Eq, Expr, Null, Num, Ord, Path, Sets, Str, Time } from '@doeixd/metakit'
import { Text } from '@doeixd/metakit/domain'
import * as Relation from '@doeixd/metakit/relation'
import { Option, Schema } from 'effect'
import { shapes, type Shape } from './shapes.js'

const Status = Schema.Literals(['open', 'closed'])
const [dotted, escaped, root] = shapes.delimiterKey.keys
/** The Schema of every generated environment. */
export const Fixture = Schema.Struct({
  int: Schema.Int,
  finite: Schema.Finite,
  number: Schema.Number,
  text: Text.schema,
  string: Schema.String,
  flag: Schema.Boolean,
  nullable: Schema.NullOr(Schema.Int),
  optional: Schema.optionalKey(Schema.Int),
  status: Status,
  items: Schema.Array(Schema.Int),
  // Row 78's shapes: keys a reader's naming uses beside the field p.q, a list of lists,
  // days and months at the calendar's ends, null lists and a null condition.
  [dotted]: Schema.Int,
  [escaped]: Schema.Int,
  [root]: Schema.Int,
  p: Schema.Struct({ q: Schema.Int }),
  grid: Schema.Array(Schema.Array(Schema.Int)),
  day: Schema.Int,
  months: Schema.Int,
  nums: Schema.NullOr(Schema.Array(Schema.Int)),
  tags: Schema.NullOr(Schema.Array(Schema.String)),
  maybe: Schema.NullOr(Schema.Boolean),
  // A list of records, which reader agreement's partial environment holds in part.
  points: Schema.Array(Schema.Struct({ n: Schema.Int, m: Schema.optionalKey(Schema.Int) })),
  // A row holding the rows related to it, which the partial environment holds in part.
  owner: Schema.Struct({ id: Schema.Int }),
})
/** The rows pointing at `owner`, held under it. */
export const Follows = Relation.make('follows', Schema.Struct({ n: Schema.Int }), {
  cardinality: 'many',
})
export type Env = typeof Fixture.Type
type Numeric = Expr.Expr<Env, number | null>
type Textual = Expr.Expr<Env, string | null>
type BooleanExpression = Expr.Expr<Env, boolean | null>
type Generated = {
  readonly expr: Expr.Expr<Env, unknown>
  /** The expression again where it is a predicate, which `Expr.judge` is asked about. */
  readonly judged: Option.Option<BooleanExpression>
  readonly env: Env
  /** The shapes of row 78 the expression reads in this environment. */
  readonly shapes: ReadonlySet<Shape>
}

const $ = Path.forSchema(Fixture)
const max = Number.MAX_SAFE_INTEGER
const integers = [0, -0, 1, -1, 2, -7, max, -max]
const finiteNumbers = [...integers, 0.5, -2.25]
const pastSafe: ReadonlyArray<number> = shapes.pastSafeRange.values
const numbers = [...finiteNumbers, ...pastSafe, NaN]
const texts = ['', 'a', ' A ', 'b', '🚀', '\uD800', '�']
const controls: ReadonlyArray<string> = shapes.controlText.values
const strings = [...texts, ...controls, '\u0000', 'a\u0000b']
const flags = [true, false]
const days: ReadonlyArray<number> = shapes.calendarEnds.days
const months: ReadonlyArray<number> = shapes.calendarEnds.months
const grids: ReadonlyArray<ReadonlyArray<ReadonlyArray<number>>> = shapes.listOfLists.values
const nulElements: ReadonlyArray<string> = shapes.nullContainer.elements
const branches: ReadonlyArray<string> = shapes.untakenBranch.branches
const pointLists: ReadonlyArray<Env['points']> = shapes.partialList.values
const related: ReadonlyArray<{
  readonly rows: ReadonlyArray<{ readonly n: number }>
  readonly whole: boolean
}> = shapes.partialRelated.values

// Mulberry32, as in sql-parity.test.ts.
const seeded = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

/** Generate reproducible expressions of depth at most five and Schema-valid environments. */
export const generate = (seed: number, count: number): ReadonlyArray<Generated> => {
  const random = seeded(seed)
  const pick = <A>(pool: ReadonlyArray<A>): A => pool[Math.floor(random() * pool.length)]!

  const owner = (): Env['owner'] => {
    const { rows, whole } = pick(related)
    return Relation.withRows({ id: pick(integers) }, Follows, rows, { whole })
  }

  const environment = (): Env => ({
    int: pick(integers),
    finite: pick(finiteNumbers),
    number: pick(numbers),
    text: pick(texts),
    string: pick(strings),
    flag: pick(flags),
    nullable: pick([null, ...integers]),
    ...(random() < 0.5 ? {} : { optional: pick(integers) }),
    status: pick(Status.literals),
    items: Array.from({ length: Math.floor(random() * 5) }, () => pick(integers)),
    [dotted]: pick(integers),
    [escaped]: pick(integers),
    [root]: pick(integers),
    p: { q: pick(integers) },
    grid: pick(grids),
    day: pick([...days, 0, 31]),
    months: pick([...months, 0, 1]),
    nums: pick([null, [], [1, 2]]),
    tags: pick([null, [], ['a']]),
    maybe: pick([null, true, false]),
    points: pick(pointLists),
    owner: owner(),
  })

  // The environment and the shapes read of it, for the expression being drawn.
  let env: Env = environment()
  let drawn = new Set<Shape>()
  const mark = (shape: Shape, when = true) => {
    if (when) drawn.add(shape)
  }

  const numericLeaf = (): Numeric =>
    pick<() => Numeric>([
      () => $.int,
      () => $.finite,
      () => {
        mark(shapes.pastSafeRange, pastSafe.includes(env.number))
        return $.number
      },
      () => $.nullable,
      () => $.optional,
      () => Expr.lit(pick(finiteNumbers)),
      () => {
        mark(shapes.pastSafeRange)
        return Expr.lit(pick(pastSafe))
      },
      () => {
        mark(shapes.delimiterKey)
        return pick([$[dotted], $[escaped], $[root], $.p.q])
      },
    ])()
  const textLeaf = (): Textual =>
    pick<() => Textual>([
      () => $.text,
      () => {
        mark(shapes.controlText, controls.includes(env.string))
        return $.string
      },
      () => Expr.lit(pick(texts)),
      () => {
        mark(shapes.controlText)
        return Expr.lit(pick(controls))
      },
    ])()

  const numeric = (depth: number): Numeric => {
    if (depth === 0) return numericLeaf()
    const child = () => numeric(depth - 1)
    return pick<() => Numeric>([
      numericLeaf,
      () => Num.add(child(), child()),
      () => Num.sub(child(), child()),
      () => Num.mul(child(), pick([0, 1, 2])),
      () => Num.neg(child()),
      () => Null.coalesce(child(), child()),
      () => Str.len(textual(depth - 1)),
      () => Arr.count($.items),
      () => Expr.when(predicate(depth - 1), { then: child(), else: child() }),
      () => Expr.match($.status, { open: child(), closed: child() }),
      () => Expr.matchOrElse($.string, { a: child() }, child()),
      () => {
        mark(shapes.listOfLists)
        return Arr.count($.grid)
      },
      () => {
        mark(shapes.calendarEnds, days.includes(env.day))
        return pick<() => Numeric>([
          () => Time.addDays($.day, child()),
          () => Time.daysBetween($.day, child()),
          () => Time.startOfMonth($.day),
        ])()
      },
      () => {
        mark(shapes.calendarEnds, days.includes(env.day) || months.includes(env.months))
        return Time.addMonths($.day, $.months)
      },
      () => {
        mark(shapes.nullContainer, env.nums === null)
        return Arr.count(Sets.include($.nums, Num.div(1, child(), { rounding: 'floor' })))
      },
      () => {
        mark(shapes.partialRelated)
        return Relation.count($.owner, Follows)
      },
    ])()
  }

  const textual = (depth: number): Textual => {
    if (depth === 0) return textLeaf()
    const child = () => textual(depth - 1)
    return pick<() => Textual>([
      textLeaf,
      () => Str.concat(child(), child()),
      () => Str.lowerAscii(child()),
      () => Str.trim(child()),
      () => Expr.when(predicate(depth - 1), { then: child(), else: child() }),
      () => {
        mark(shapes.untakenBranch, env.maybe === shapes.untakenBranch.condition)
        return Expr.when($.maybe, { then: pick(branches), else: pick(branches) })
      },
    ])()
  }

  const predicate = (depth: number): BooleanExpression => {
    if (depth === 0) return pick<BooleanExpression>([$.flag, Expr.lit(pick(flags))])
    const child = () => predicate(depth - 1)
    const number = () => numeric(depth - 1)
    const text = () => textual(depth - 1)
    return pick<() => BooleanExpression>([
      () => Ord.lt(number(), number()),
      () => Ord.gte(number(), number()),
      () => Eq.equals(number(), number()),
      () => Eq.is($.number, $.number),
      () => Eq.is(text(), text()),
      () => Bool.and(child(), child()),
      () => Bool.or(child(), child()),
      () => Bool.not(child()),
      () => Null.isNull(number()),
      () => Str.contains(text(), text()),
      () => Expr.when(child(), { then: child(), else: child() }),
      () => {
        mark(shapes.listOfLists)
        return Arr.isEmpty($.grid)
      },
      () => {
        mark(shapes.nullContainer, env.tags === null)
        return Null.isNull(Sets.include($.tags, pick(nulElements)))
      },
      () => {
        mark(shapes.partialList, env.points.length > 0)
        return Eq.is($.points, pick(pointLists))
      },
      ...(depth > 1
        ? [
            () => Arr.any($.items, item => Ord.lt(item, numeric(depth - 2))),
            () => Arr.every($.items, item => Ord.gte(item, numeric(depth - 2))),
            () => {
              mark(shapes.partialList, env.points.length > 0)
              return Arr.any($.points, point => Ord.lt(point.n, numeric(depth - 2)))
            },
            () => {
              mark(shapes.partialRelated)
              // A body over related rows reads no other row (`Relation.any`), so not `numeric`.
              return Relation.any($.owner, Follows, follow => Ord.lt(follow.n, $.int))
            },
          ]
        : []),
    ])()
  }

  return Array.from({ length: count }, () => {
    env = environment()
    drawn = new Set()
    const depth = pick([1, 2, 3, 4, 5])
    const [expr, judged] = pick<
      () => readonly [Generated['expr'], Option.Option<BooleanExpression>]
    >([
      () => [numeric(depth), Option.none()],
      () => {
        const asked = predicate(depth)
        return [asked, Option.some(asked)]
      },
      () => [textual(depth), Option.none()],
      () => [$.items, Option.none()],
      () => [$, Option.none()],
    ])()
    return { expr, judged, env, shapes: drawn }
  })
}
