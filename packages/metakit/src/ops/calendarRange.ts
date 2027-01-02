/**
 * The calendar days every reader holds, `0001-01-01` to `9999-12-31` as
 * epoch days: apart from the `time.*` operators, so a reader that tests a
 * value against the range (the laws' `calendarDays` domain) imports none of
 * them.
 */

/** `0001-01-01` as an epoch day. */
export const EARLIEST_DAY = -719_162
/** `9999-12-31` as an epoch day. */
export const LATEST_DAY = 2_932_896
