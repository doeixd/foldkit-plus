/**
 * Timezone-free `CalendarDay` Schema backed by integer epoch days (days since
 * 1970-01-01), with symbolic arithmetic and ordering lowering directly to
 * integer `num.add`, `num.sub`, and `ord.*`.
 */
import { Data, Result, Schema } from 'effect'
import * as Bool from '../ops/bool.js'
import { scalarCall } from '../ops/core.js'
import type { ExprInput } from '../ops/core.js'
import * as Eq from '../ops/eq.js'
import * as Ord from '../ops/ord.js'
import * as Time from '../ops/time.js'
import type { Expr } from '../path.js'
import { DOMAIN_ANNOTATION_KEY } from './annotation.js'

export const CalendarDayBrand: unique symbol = /*#__PURE__*/ Symbol('metakit/CalendarDay')

/** Integer epoch day (0 = `1970-01-01`), timezone-free. */
export type CalendarDayValue = number & { readonly [CalendarDayBrand]: true }

export class InvalidCalendarDayError extends Data.TaggedError('InvalidCalendarDayError')<{
  readonly input: string | number
  readonly reason: string
}> {}

const MS_PER_DAY = 86_400_000
const ISO_DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/

/** `0001-01-01`, the first day the ISO conversions accept. */
export const earliest = -719_162 as CalendarDayValue
/** `9999-12-31`, the last day the ISO conversions accept. */
export const latest = 2_932_896 as CalendarDayValue

/**
 * Effect `Schema` for an integer epoch-day `CalendarDay` with `@doeixd/metakit/domain`
 * metadata. It holds any safe integer; the ISO conversions cover
 * `earliest` to `latest` (years 0001 to 9999).
 */
export const schema: Schema.Codec<CalendarDayValue, number> = Schema.Int.annotate({
  [DOMAIN_ANNOTATION_KEY]: { kind: 'calendarDay' },
} as Schema.Annotations.Annotations) as Schema.Codec<CalendarDayValue, number>

/**
 * Parse an ISO `YYYY-MM-DD` string, years 0001 to 9999, into an exact
 * epoch-day `CalendarDayValue`. Refuses a day the month does not have.
 */
export const fromIso = (iso: string): Result.Result<CalendarDayValue, InvalidCalendarDayError> => {
  const m = ISO_DAY_RE.exec(iso)
  if (m === null) {
    return Result.fail(new InvalidCalendarDayError({ input: iso, reason: 'expected YYYY-MM-DD' }))
  }
  const year = Number(m[1])
  const month = Number(m[2])
  const day = Number(m[3])
  if (year < 1) {
    return Result.fail(
      new InvalidCalendarDayError({ input: iso, reason: 'years 0001 to 9999 are supported' }),
    )
  }
  // `Date.UTC` reads years 0 to 99 as 1900 to 1999; `setUTCFullYear` does not.
  const check = new Date(0)
  check.setUTCFullYear(year, month - 1, day)
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() + 1 !== month ||
    check.getUTCDate() !== day
  ) {
    return Result.fail(new InvalidCalendarDayError({ input: iso, reason: 'no such day' }))
  }
  return Result.succeed((check.getTime() / MS_PER_DAY) as CalendarDayValue)
}

/** Parse a known-valid ISO `YYYY-MM-DD` string, throwing on invalid input. */
export const parseIsoUnsafe = (iso: string): CalendarDayValue => {
  const res = fromIso(iso)
  if (Result.isFailure(res)) {
    throw new Error(`[metakit] Invalid CalendarDay ISO string: "${iso}"`)
  }
  return res.success
}

/**
 * Format an epoch-day `CalendarDayValue` as `YYYY-MM-DD`. Refuses a day that
 * is not an integer or lies outside `earliest` to `latest`.
 */
export const toIso = (day: CalendarDayValue): Result.Result<string, InvalidCalendarDayError> => {
  if (!Number.isInteger(day) || day < earliest || day > latest) {
    return Result.fail(
      new InvalidCalendarDayError({
        input: day,
        reason: `expected an integer day from ${earliest} (0001-01-01) to ${latest} (9999-12-31)`,
      }),
    )
  }
  const d = new Date(day * MS_PER_DAY)
  const y = String(d.getUTCFullYear()).padStart(4, '0')
  const m = String(d.getUTCMonth() + 1).padStart(2, '0')
  const dd = String(d.getUTCDate()).padStart(2, '0')
  return Result.succeed(`${y}-${m}-${dd}`)
}

type DayInput<Env> = ExprInput<Env, CalendarDayValue>

/** Add an integer number of days to a `CalendarDay`. */
export const addDays = <E1, E2>(
  day: DayInput<E1>,
  days: ExprInput<E2, number>,
): Expr<E1 & E2, CalendarDayValue> =>
  // cast: `time.addDays` of a calendar day is a calendar day; the brand is ours, not the operator's.
  Time.addDays(day, days) as Expr<E1 & E2, CalendarDayValue>

/** Add an integer number of months to a `CalendarDay`, clamping to month-end. */
export const addMonths = <E1, E2>(
  day: DayInput<E1>,
  months: ExprInput<E2, number>,
): Expr<E1 & E2, CalendarDayValue> =>
  // cast: as `addDays`: the result of `time.addMonths` on a calendar day is one.
  Time.addMonths(day, months) as Expr<E1 & E2, CalendarDayValue>

/** Signed day difference `a - b` in days. */
export const daysBetween = <E1, E2>(a: DayInput<E1>, b: DayInput<E2>): Expr<E1 & E2, number> =>
  Time.daysBetween(a, b)

/** Signed day difference `a - b` in days. */
export const diffDays = daysBetween

/** First day of the calendar month holding `day`. */
export const startOfMonth = <E>(day: DayInput<E>): Expr<E, CalendarDayValue> =>
  // cast: as `addDays`: the first day of a calendar day's month is a calendar day.
  Time.startOfMonth(day) as Expr<E, CalendarDayValue>

/** Whether half-open calendar-day ranges `[s1, e1)` and `[s2, e2)` overlap. */
export const overlaps = <F1, F2, F3, F4>(
  s1: DayInput<F1>,
  e1: DayInput<F2>,
  s2: DayInput<F3>,
  e2: DayInput<F4>,
): Expr<F1 & F2 & F3 & F4, boolean> => Time.overlaps(s1, e1, s2, e2)

export const before = <E1, E2>(a: DayInput<E1>, b: DayInput<E2>): Expr<E1 & E2, boolean> =>
  Ord.lt(a, b)

export const onOrBefore = <E1, E2>(a: DayInput<E1>, b: DayInput<E2>): Expr<E1 & E2, boolean> =>
  Ord.lte(a, b)

export const after = <E1, E2>(a: DayInput<E1>, b: DayInput<E2>): Expr<E1 & E2, boolean> =>
  Ord.gt(a, b)

export const onOrAfter = <E1, E2>(a: DayInput<E1>, b: DayInput<E2>): Expr<E1 & E2, boolean> =>
  Ord.gte(a, b)

export const is = <E1, E2>(a: DayInput<E1>, b: DayInput<E2>): Expr<E1 & E2, boolean> =>
  scalarCall(Eq.isOp, [a, b])

export const between = <E1, E2, E3>(
  value: DayInput<E1>,
  lo: DayInput<E2>,
  hi: DayInput<E3>,
): Expr<E1 & E2 & E3, boolean> => Bool.and(onOrAfter(value, lo), onOrBefore(value, hi))
