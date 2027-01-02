/**
 * Type tests for `Node.Rows.fold`, `Node.Fold`, `Node.RowsReader` and the
 * folds `@doeixd/metakit` exports.
 */
import { Option } from 'effect'
import { anyFold, countFold, Node } from '@doeixd/metakit'

type Equals<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false
const holds = <T extends true>(): T => true as T

const over = Node.RowsOver.List({ list: Node.Lit({ value: [] }) })

const built = Node.Rows({
  fold: anyFold,
  over,
  where: Option.none(),
  value: Option.none(),
  set: [],
  binder: Node.binder(),
})
holds<Equals<typeof built, Node.Rows>>()
holds<Equals<typeof built.fold, Node.Fold>>()
holds<Equals<typeof built.fold.id, Node.RowsFold>>()
holds<Equals<typeof countFold, Node.Fold>>()
holds<Equals<(typeof Node.rowsFolds)[number], Node.RowsFold>>()
holds<Equals<ReturnType<typeof Node.unknownFold>, Node.Refusal | undefined>>()

// A fold of one's own has the type `Node.Fold` (its id and both halves of its reading); at run time the constructor refuses it, since the kernel did not build it.
const custom: Node.Fold = {
  id: 'count',
  givesNull: 'always',
  evaluate: (_rows, _source, _env, _at) => null,
  judge: <T>(_rows: Node.Rows, _env: unknown, reader: Node.RowsReader<T>) => reader.value(null),
}
Node.Rows({ ...built, fold: custom })

Node.Rows({
  // @ts-expect-error a fold is a descriptor, not its id
  fold: 'any',
  over,
  where: Option.none(),
  value: Option.none(),
  set: [],
  binder: Node.binder(),
})

// @ts-expect-error a descriptor's id is one of the folds
const bogus: Node.Fold = { ...custom, id: 'bogus' }

Node.Rows({
  ...built,
  // @ts-expect-error the reading is the fold's, not a field of the node
  reading: custom,
})

// @ts-expect-error a fold names the binder its body's element reads are bound to
Node.Rows({
  fold: anyFold,
  over,
  where: Option.none(),
  value: Option.none(),
  set: [],
})

export { bogus }
