/**
 * A list whose rows are found by a key, held as a table: changing, adding or
 * dropping one row of 100,000 costs what it costs in 1,000. A list is held
 * this way where its Schema is `Arr.keyed(Line, each => each.id)`; build a
 * value with `Keyed.empty(Lines)` or `Keyed.make(Lines, rows)`, or decode the
 * array a keyed list encodes to. Every reader of an expression reads it as
 * the list of its rows in order. A page running a lowered step holds the
 * same table without Effect (`@doeixd/metakit/lowered`); `Keyed.fromTable`
 * reads one as a `Keyed` without copying it.
 */
export {
  empty,
  fromTable,
  get,
  has,
  indexOf,
  isKeyed,
  keys,
  make,
  partial,
  toArray,
  type Keyed,
} from './keyedList.js'
export type { KeyedTable } from './keyedTable.js'
