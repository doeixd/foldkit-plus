/**
 * Type tests for `Node.Rows.reading`, `Node.RowsReading`, `Node.RowsReader`,
 * and `rows` from `@doeixd/metakit/build`.
 */
import { Option } from 'effect'
import { Node } from '@doeixd/metakit'
import { rows } from '@doeixd/metakit/build'

type Equals<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false
const holds = <T extends true>(): T => true as T

const over = Node.RowsOver.List({ list: Node.Lit({ value: [] }) })

// `rows` builds a `Node.Rows` carrying `Node.RowsReading`.
const built = rows({
  fold: 'any',
  over,
  where: Option.none(),
  value: Option.none(),
  set: [],
  binder: Node.binder(),
})
holds<Equals<typeof built, Node.Rows>>()
holds<Equals<typeof built.reading, Node.RowsReading>>()

// `Node.Rows` accepts an explicit `reading` of type `Node.RowsReading`.
const customReading: Node.RowsReading = {
  evaluate: (_rows, _source, _env, _at) => null,
  judge: <T>(_rows: Node.Rows, _env: unknown, reader: Node.RowsReader<T>) => reader.value(null),
}
const manual = Node.Rows({
  fold: 'count',
  over,
  where: Option.none(),
  value: Option.none(),
  set: [],
  binder: Node.binder(),
  reading: customReading,
})
holds<Equals<typeof manual, Node.Rows>>()

// @ts-expect-error Node.Rows requires `reading`
Node.Rows({
  fold: 'any',
  over,
  where: Option.none(),
  value: Option.none(),
  set: [],
  binder: Node.binder(),
})

rows({
  // @ts-expect-error rows rejects an unknown fold kind
  fold: 'bogus',
  over,
  where: Option.none(),
  value: Option.none(),
  set: [],
  binder: Node.binder(),
})

rows({
  fold: 'any',
  over,
  where: Option.none(),
  value: Option.none(),
  set: [],
  binder: Node.binder(),
  // @ts-expect-error rows attaches reading itself and does not accept it in parts
  reading: customReading,
})

// @ts-expect-error a fold names the binder its body's element reads are bound to
rows({
  fold: 'any',
  over,
  where: Option.none(),
  value: Option.none(),
  set: [],
})
