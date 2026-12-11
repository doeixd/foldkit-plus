/**
 * Questions asked of the rows of another kind that point at a row
 * (`@doeixd/metakit/relation`): does any follow row point at this author with me as
 * its follower, how many lines does this order have, what do they sum to.
 *
 * A relation names the kind of the pointing rows and the field they point
 * by (`Follow.followee`), and the Schema of a pointing row. An environment
 * holds the rows pointing at a row under that row, at the segment
 * `<Follow.followee`, as `{ rows, whole }`, where `whole` says whether these
 * are all of them. Evaluation folds them; `Expr.judge` folds them where all
 * are held, and with some held answers `any` once one passes and `every`
 * once one fails; SQL writes a correlated subquery from a table of relations
 * (`Sql.toWhere`'s `relations`, `Drizzle.toWhere`'s); the checker and the
 * solver answer `Unknown`.
 *
 * A body reads the pointing row through the path it is handed, and may read any slice but the
 * one the row asked about is in: SQL carries no second row into a subquery.
 */
import { Option, Pipeable } from 'effect'
import type { Schema } from 'effect'
import { fieldsOf } from './fieldSelector.js'
import type * as Path from './path.js'
import * as Node from './node.js'
import { assertCommutativeMonoid, bodyOf, type CommutativeMonoid, type Each } from './ops/arr.js'
import { toNode, wrap, type EnvOfInput, type ExprInput, type NullOf } from './ops/core.js'
import { readsOfNode } from './ops/reads.js'
import {
  anyFold,
  countFold,
  everyFold,
  maxFold,
  minFold,
  reduceFold,
  sumFold,
} from './ops/folds.js'
import type { Expr } from './path.js'

/**
 * Cardinality of a relation from parent to child rows, as declared. No reader
 * assumes it: evaluation, the prover, the judge and SQL read every related row
 * the slot holds, however many the label allows, since no Schema holds the
 * slot and nothing checks the rows against the label.
 */
export type Cardinality = 'one' | 'optional' | 'many'

/** Referential action when the parent row is deleted. */
export type OnDelete = 'restrict' | 'cascade' | 'setNull'

/** A field of `Row`, or a non-empty tuple of its fields for a composite key. */
export type KeyFields<Row> =
  | Path.Fields<Row>[keyof Path.Fields<Row>]
  | readonly [
      Path.Fields<Row>[keyof Path.Fields<Row>],
      ...Path.Fields<Row>[keyof Path.Fields<Row>][],
    ]

/** Picks the key of `Row`: `child => child.authorId`, or `child => [child.tenantId, child.roomCode]`. */
export type KeySelector<Row> = (row: Path.Fields<Row>) => KeyFields<Row>

/** Optional relational metadata on a `Relation`. */
export interface RelationOptions<Row> {
  readonly cardinality?: Cardinality
  /** The field(s) of the pointing row that point at the parent. */
  readonly foreignKey?: KeySelector<Row>
  readonly onDelete?: OnDelete
}

const relationProto = /*#__PURE__*/ (() => ({
  pipe(this: unknown) {
    return Pipeable.pipeArguments(this, arguments)
  },
  toString(this: { readonly name: string }) {
    return `Relation(${this.name})`
  },
  [Symbol.for('nodejs.util.inspect.custom')](this: { readonly name: string }) {
    return `Relation(${this.name})`
  },
}))()

/** The rows of one kind pointing at a row of another through one of their fields. */
export interface Relation<Row> extends Pipeable.Pipeable {
  readonly _tag: 'Relation'
  /** The kind and the field it points by, as `Follow.followee`. */
  readonly name: string
  /** The Schema of a pointing row. */
  readonly row: Schema.Codec<Row>
  /** Cardinality from parent row to pointing rows, as declared; no reader assumes it (`Cardinality`). */
  readonly cardinality?: Cardinality
  /** Foreign-key field(s) on the child row pointing to the parent. */
  readonly foreignKey?: string | ReadonlyArray<string>
  /** Primary/key field(s) on the parent row (default `'id'`). */
  readonly parentKey?: string | ReadonlyArray<string>
  /** Referential action when the parent row is deleted. */
  readonly onDelete?: OnDelete
}

const build = <Row>(
  name: string,
  row: Schema.Top,
  parts: {
    readonly cardinality?: Cardinality | undefined
    readonly foreignKey?: string | ReadonlyArray<string> | undefined
    readonly parentKey?: string | ReadonlyArray<string> | undefined
    readonly onDelete?: OnDelete | undefined
  },
): Relation<Row> =>
  Object.assign(Object.create(relationProto) as Relation<Row>, {
    _tag: 'Relation' as const,
    name,
    // cast: a Schema.Top holds no decoded type; Row is carried by the caller's Relation<Row> annotation
    row: row as Schema.Codec<Row, unknown, unknown, unknown>,
    ...(parts.cardinality === undefined ? {} : { cardinality: parts.cardinality }),
    ...(parts.foreignKey === undefined ? {} : { foreignKey: parts.foreignKey }),
    ...(parts.parentKey === undefined ? {} : { parentKey: parts.parentKey }),
    ...(parts.onDelete === undefined ? {} : { onDelete: parts.onDelete }),
  })

/**
 * Declare a relation: `Relation.make('Follow.followee', Follow, { cardinality: 'many' })`.
 * Its `foreignKey` selects field(s) of the pointing row; a relation that names
 * the parent's key as well is declared with `define`, which checks the two.
 */
export const make = <S extends Schema.Top>(
  name: string,
  row: S,
  options?: RelationOptions<S['Type']>,
): Relation<S['Type']> =>
  build(name, row, {
    cardinality: options?.cardinality,
    foreignKey:
      options?.foreignKey === undefined
        ? undefined
        : fieldsOf(Option.some(row.ast), options.foreignKey, `Relation.make("${name}")`),
    onDelete: options?.onDelete,
  })

/**
 * Declare a relation between a `parent` Schema and a `child` Schema:
 * `foreignKey` selects the child's field(s) that point at the parent, and
 * `parentKey` the parent's (default its `id`), one for one where the key is
 * composite.
 */
export const define = <Parent extends Schema.Top, Child extends Schema.Top>(config: {
  readonly name: string
  readonly parent: Parent
  readonly child: Child
  readonly foreignKey: KeySelector<Child['Type']>
  readonly parentKey?: KeySelector<Parent['Type']>
  readonly cardinality?: Cardinality
  readonly onDelete?: OnDelete
}): Relation<Child['Type']> => {
  const at = `Relation.define("${config.name}")`
  const foreignKey = fieldsOf(Option.some(config.child.ast), config.foreignKey, at)
  const parentKey =
    config.parentKey === undefined
      ? undefined
      : fieldsOf(Option.some(config.parent.ast), config.parentKey, at)
  const fk = typeof foreignKey === 'string' ? [foreignKey] : foreignKey
  const pk =
    parentKey === undefined ? ['id'] : typeof parentKey === 'string' ? [parentKey] : parentKey
  if (fk.length !== pk.length) {
    throw new Error(
      `[metakit] ${at}: foreignKey has ${fk.length} column(s) but parentKey has ${pk.length}.`,
    )
  }
  return build(config.name, config.child, {
    cardinality: config.cardinality,
    foreignKey,
    parentKey,
    onDelete: config.onDelete,
  })
}

/**
 * Attach the rows pointing at `row` through `relation` for in-memory
 * evaluation and partial evaluation (`whole` defaults to `true`).
 */
export const withRows = <Target extends object, Row>(
  row: Target,
  relation: Relation<Row>,
  rows: ReadonlyArray<Row>,
  options?: { readonly whole?: boolean },
): Target =>
  ({
    ...row,
    [Node.relatedSegment(relation.name)]: { rows, whole: options?.whole ?? true },
  }) as Target

/** The row a question is asked of: an expression giving it, null where there is none. */
type RowInput = ExprInput<never, object | null>

/** A body over the pointing rows, which reads nothing of the slice the row asked of is in. */
const bodyOver = <Row>(
  of: Node.Node,
  relation: Relation<Row>,
  build: (each: Each<Row>) => unknown,
  name: string,
  binder: Node.Binder,
): Node.Node => {
  const body = bodyOf(
    Option.some(relation.row.ast),
    build as (each: Each<unknown>) => unknown,
    name,
    binder,
  )
  const slice = Node.$is('Path')(of) ? of.segments[0] : undefined
  const reads = Option.getOrElse(readsOfNode(body), () => [])
  const own = reads.find(segments => slice !== undefined && segments[0] === slice)
  if (own !== undefined) {
    throw new Error(
      `[metakit] ${name}: a body over ${relation.name} reads "${own.join('.')}", in the slice of the row it is asked of; SQL carries no second row`,
    )
  }
  return body
}

const related = <Row>(
  fold: Node.Fold,
  of: RowInput,
  relation: Relation<Row>,
  parts: {
    readonly test?: ((each: Each<Row>) => unknown) | undefined
    readonly value?: ((each: Each<Row>) => unknown) | undefined
    readonly op?: Node.ForeignOp | undefined
  },
): Node.Node => {
  const row = toNode(of)
  const name = `Relation.${fold.id}`
  const binder = Node.binder()
  return Node.Rows({
    fold,
    over: Node.RowsOver.Related({
      of: row,
      relation: relation.name,
      ...(relation.cardinality === undefined ? {} : { cardinality: relation.cardinality }),
    }),
    where: Option.map(Option.fromUndefinedOr(parts.test), test =>
      bodyOver(row, relation, test, name, binder),
    ),
    value: Option.map(Option.fromUndefinedOr(parts.value), value =>
      bodyOver(row, relation, value, name, binder),
    ),
    set: [],
    ...(parts.op === undefined ? {} : { op: parts.op }),
    binder,
  })
}

type Test = ExprInput<never, boolean | null>
type Value = ExprInput<never, number | null>

/** Whether some row pointing at `of` through `relation` passes `test` (`exists`): false over none. */
export const any = <O extends RowInput, Row, R extends Test>(
  of: O,
  relation: Relation<Row>,
  test: (each: Each<Row>) => R,
): Expr<EnvOfInput<O> & EnvOfInput<R>, boolean | NullOf<O>> =>
  wrap(related(anyFold, of, relation, { test }))

/** Whether every row pointing at `of` passes `test`: true over none, and a null test fails. */
export const every = <O extends RowInput, Row, R extends Test>(
  of: O,
  relation: Relation<Row>,
  test: (each: Each<Row>) => R,
): Expr<EnvOfInput<O> & EnvOfInput<R>, boolean | NullOf<O>> =>
  wrap(related(everyFold, of, relation, { test }))

/** How many rows point at `of`, or how many of them pass `test`. */
export const count = <O extends RowInput, Row, R extends Test = true>(
  of: O,
  relation: Relation<Row>,
  test?: (each: Each<Row>) => R,
): Expr<EnvOfInput<O> & EnvOfInput<R>, number | NullOf<O>> =>
  wrap(related(countFold, of, relation, { test }))

/** A fold of `value` over the rows pointing at `of` that pass `test`. */
type Numeric<Result> = <O extends RowInput, Row, V extends Value, R extends Test = true>(
  of: O,
  relation: Relation<Row>,
  value: (each: Each<Row>) => V,
  test?: (each: Each<Row>) => R,
) => Expr<EnvOfInput<O> & EnvOfInput<V> & EnvOfInput<R>, Result | NullOf<O>>

const numeric =
  (fold: Node.Fold) =>
  (
    of: RowInput,
    relation: Relation<unknown>,
    value: (each: Each<unknown>) => unknown,
    test?: (each: Each<unknown>) => unknown,
  ): Expr<unknown, unknown> =>
    wrap(related(fold, of, relation, { value, test }))

/** The total of `value` over the rows pointing at `of` that pass `test`: 0 over none. */
export const sum: Numeric<number> = numeric(sumFold) as Numeric<number>

/** The least `value` of the rows pointing at `of` that pass `test`: null over none. */
export const min: Numeric<number | null> = numeric(minFold) as Numeric<number | null>

/** The greatest `value` of the rows pointing at `of` that pass `test`: null over none. */
export const max: Numeric<number | null> = numeric(maxFold) as Numeric<number | null>

/**
 * Fold `value` over the rows pointing at `of` that pass `test` using a
 * declared commutative-monoid operation `op`: returns `op`'s identity over no
 * rows and skips null contributions.
 */
export const reduce = <
  O extends RowInput,
  Row,
  Op extends CommutativeMonoid,
  V extends ExprInput<never, Schema.Schema.Type<Op['descriptor']['result']> | null>,
  R extends Test = true,
>(
  of: O,
  relation: Relation<Row>,
  op: Op,
  value: (each: Each<Row>) => V,
  test?: (each: Each<Row>) => R,
): Expr<
  EnvOfInput<O> & EnvOfInput<V> & EnvOfInput<R>,
  Schema.Schema.Type<Op['descriptor']['result']> | NullOf<O>
> => {
  assertCommutativeMonoid(op.descriptor, 'Relation.reduce')
  return wrap(related(reduceFold, of, relation, { op: op.descriptor, value, test }))
}
