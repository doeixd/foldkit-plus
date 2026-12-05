import { Option, Schema } from 'effect'
import { defineTaggedUnion } from 'foldkit/schema'
import * as RowModelMembers from './rowModelMembers.js'

/**
 * How many rows a grid can address. A local array, or a server that reports
 * its total, is `Known`; a cursor that has not reached its end is `Unknown`,
 * with the rows seen so far as a lower bound.
 */
export const RowCount = defineTaggedUnion({
  /** Exactly `total` rows, loaded or not. */
  Known: { total: Schema.Number },
  /** At least `atLeast` rows; more may follow. */
  Unknown: { atLeast: Schema.Number },
})
export type RowCount = typeof RowCount.Type

/**
 * Where the rows' source stands, for a view to say: `Loading` before any
 * answer, `Refreshing` while a newer one is on its way and the rows shown are
 * the last good ones, `Failed` with what went wrong. The grid holds no
 * loading state of its own; the source's owner (Remote, a store) says this.
 */
export const RowStatus = defineTaggedUnion({
  Ready: {},
  Loading: {},
  Refreshing: {},
  Failed: { message: Schema.String },
})
export type RowStatus = typeof RowStatus.Type

/** The number of row indexes a grid may address: the total, or the lower bound. */
export const addressableRows = RowCount.match({
  Known: ({ total }) => total,
  Unknown: ({ atLeast }) => atLeast,
})

/**
 * Logical row space: rows by index, each with a stable key, whatever stores
 * or fetches them. Indexes follow the order the application supplies, so a
 * sorted or filtered result is the application's, not the grid's. An index
 * that is in range may still have no row yet (a page not loaded), so every
 * lookup is an `Option`.
 */
export interface RowModel<Row> {
  readonly count: RowCount
  rowAt(index: number): Option.Option<Row>
  keyAt(index: number): Option.Option<string>
  indexOf(key: string): Option.Option<number>
}

interface ArrayModel {
  readonly key: (row: never) => string
  readonly model: RowModel<unknown>
}

// One model per array, so a view that keeps its rows array between renders
// indexes the keys once. A key function made inline on every render misses.
const arrayModels = new WeakMap<ReadonlyArray<unknown>, ArrayModel>()

const isIndex = (index: number, count: number): boolean =>
  Number.isInteger(index) && index >= 0 && index < count

const makeArrayModel = <Row>(
  rows: ReadonlyArray<Row>,
  key: (row: Row) => string,
): RowModel<Row> => {
  const keys = rows.map(key)
  const indexes = new Map<string, number>()
  keys.forEach((rowKey, index) => {
    const earlier = indexes.get(rowKey)
    if (earlier !== undefined) {
      throw new Error(
        `RowModel.fromArray: rows ${earlier} and ${index} share the key "${rowKey}"; a row key must identify one row.`,
      )
    }
    indexes.set(rowKey, index)
  })
  return {
    count: RowCount.Known({ total: rows.length }),
    rowAt: index => (isIndex(index, rows.length) ? Option.some(rows[index]!) : Option.none()),
    keyAt: index => (isIndex(index, keys.length) ? Option.some(keys[index]!) : Option.none()),
    indexOf: rowKey => Option.fromUndefinedOr(indexes.get(rowKey)),
  }
}

// One mapped model per row model and input, so a projection built from it is
// kept across renders while neither changes.
const mappedModels = new WeakMap<
  RowModel<unknown>,
  { readonly input: object; readonly model: RowModel<unknown> }
>()

/**
 * Rows held in memory, in the order given. Throws when two rows share a
 * key, since focus and selection would then name two rows at once.
 */
export const fromArray = <Row>(
  rows: ReadonlyArray<Row>,
  key: (row: Row) => string,
): RowModel<Row> => {
  const cached = arrayModels.get(rows)
  if (cached !== undefined && cached.key === key) return cached.model as RowModel<Row>
  const model = makeArrayModel(rows, key)
  arrayModels.set(rows, { key, model })
  return model
}

/**
 * The rows with each one transformed as it is read: a local edit laid over
 * a row a server sent, say. `make` turns `input` into the per-row function,
 * once per `rows` and `input`, so a lookup it builds is built once; the
 * result is the same model while both are, and a new one when either
 * changes. Keys, count and order are `rows`' own, so `make`'s function must
 * keep each row's key.
 */
export const mapRows = <Row, Mapped, Input extends object>(
  rows: RowModel<Row>,
  input: Input,
  make: (input: Input) => (row: Row) => Mapped,
): RowModel<Mapped> => {
  const cached = mappedModels.get(rows)
  if (cached !== undefined && cached.input === input) return cached.model as RowModel<Mapped>
  const each = make(input)
  const model: RowModel<Mapped> = {
    count: rows.count,
    rowAt: index => Option.map(rows.rowAt(index), each),
    keyAt: index => rows.keyAt(index),
    indexOf: key => rows.indexOf(key),
  }
  mappedModels.set(rows, { input, model })
  return model
}

export { RowModelMembers as RowModel }
