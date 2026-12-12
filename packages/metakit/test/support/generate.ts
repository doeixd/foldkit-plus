import { Arr, Bool, Eq, Expr, Opt, Num, Ord, Path, Sets, Str, Time } from '@doeixd/metakit'
import { Text } from '@doeixd/metakit/domain'
import * as Relation from '@doeixd/metakit/relation'
import { Option, Schema } from 'effect'
import { valuesForSchema } from '../../src/conformanceValues.js'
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
const Follow = Schema.Struct({ n: Schema.Int })
/**
 * The rows pointing at `owner`, held under it, by a relation of each declared
 * cardinality: every one holds the same rows, so a `'one'` or `'optional'`
 * relation holds several (row 78's `relatedBeyondAssumed`, #755).
 */
export const Follows = shapes.relatedBeyondAssumed.cardinalities.map(cardinality =>
  Relation.make(cardinality === 'many' ? 'follows' : `follows_${cardinality}`, Follow, {
    cardinality,
  }),
)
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
const pastSafe: ReadonlyArray<number> = shapes.pastSafeRange.values
const controls: ReadonlyArray<string> = shapes.controlText.values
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

  const drawnEnvs = valuesForSchema(Fixture, { seed, count: Math.min(count, 64) }).values
  const base = drawnEnvs[0]!
  const envPool: ReadonlyArray<Env> = [
    ...drawnEnvs,
    ...days.map(day => ({ ...base, day })),
    ...months.map(month => ({ ...base, months: month })),
    ...grids.map(grid => ({ ...base, grid })),
    ...pointLists.map(points => ({ ...base, points })),
  ]
  const finiteLiterals = valuesForSchema(Schema.Finite, { seed: seed + 1, count: 16 }).values
  const textLiterals = valuesForSchema(Text.schema, { seed: seed + 2, count: 16 }).values

  // How many related rows the current environment holds under each relation, and whether it holds the slot.
  let heldRows = 0
  let slotHeld = true
  // Every fourth environment holds no related slot, as decoding a value gives; taken in turn, not drawn, as below.
  let environments = 0
  const environment = (): Env => {
    const picked = pick(envPool)
    const { rows } = pick(related)
    heldRows = rows.length
    slotHeld = environments++ % 4 !== 3
    // A full environment holds the complete relation (`whole: true`) or none;
    // partial environments (`whole: false`) are derived by `partialOf` in reader-agreement.
    return slotHeld
      ? {
          ...picked,
          owner: Follows.reduce(
            (owner, follows) => Relation.withRows(owner, follows, rows, { whole: true }),
            picked.owner,
          ),
        }
      : { ...picked, owner: { id: picked.owner.id } }
  }
  /**
   * The next relation of `Follows`, marking row 78's shape where it holds more
   * rows than its label allows, or no slot. Taken in turn, not drawn, so the
   * seed's draws (and the corpus built from them) stay as they were.
   */
  let turn = 0
  const follows = () => {
    const relation = Follows[turn++ % Follows.length]!
    mark(
      shapes.relatedBeyondAssumed,
      !slotHeld || (relation.cardinality !== 'many' && heldRows > 1),
    )
    return relation
  }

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
      () => Expr.lit(pick(finiteLiterals)),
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
      () => Expr.lit(pick(textLiterals)),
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
      () => Opt.getOrElse(child(), child()),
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
        return Relation.count($.owner, follows())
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
    if (depth === 0) return pick<BooleanExpression>([$.flag, Expr.lit(pick([true, false]))])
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
      () => Opt.isNone(number()),
      () => Str.contains(text(), text()),
      () => Expr.when(child(), { then: child(), else: child() }),
      () => {
        mark(shapes.listOfLists)
        return Arr.isEmpty($.grid)
      },
      () => {
        mark(shapes.nullContainer, env.tags === null)
        return Opt.isNone(Sets.include($.tags, pick(nulElements)))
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
              return Relation.any($.owner, follows(), follow => Ord.lt(follow.n, $.int))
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
