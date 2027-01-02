/** Two-ended typed relations (`@doeixd/metakit/relation`): pure value module (no reader imports). */
import { nodeOf } from './term.js'
import { Match, Option, Pipeable } from 'effect'
import type { Schema, SchemaAST } from 'effect'
import { fieldsOf } from './fieldSelector.js'
import * as Path from './path.js'
import type { Expr } from './path.js'
import { made } from './made.js'
import * as Node from './node.js'
import { joinedReadForms, readForms } from './pathReadOf.js'
import { assertCommutativeMonoid, bodyOf, type CommutativeMonoid, type Each } from './ops/arr.js'
import { andOp, notOp } from './ops/bool.js'
import { toNode, wrap, type ExprInput, type NullIn } from './ops/core.js'
import { relationRef, withRelated } from './foldMade.js'
import { isOp } from './ops/eq.js'
import {
  anyFold,
  countDistinctFold,
  countFold,
  everyFold,
  maxFold,
  minFold,
  reduceFold,
  sumFold,
  theFold,
} from './ops/folds.js'
import { isNullOp } from './ops/optOps.js'
import { getOp } from './ops/recGet.js'
import { freeze } from './platform.js'
import { assertCompatibleFields, assertDeclared, fieldAst } from './relationCheck.js'
import {
  RelationTypeId,
  relationRecord,
  scopedWhere,
  type FoldScope,
  type FromOf,
  type RelationVariance,
  type ScopedRelation,
  type ToOf,
} from './relationScope.js'

export {
  RelationTypeId,
  type FoldScope,
  type FromOf,
  type RelationVariance,
  type ScopedRelation,
  type ToOf,
} from './relationScope.js'

/** @deprecated */ export type Cardinality = 'one' | 'optional' | 'many'
/** @deprecated */ export type OnDelete = 'restrict' | 'cascade' | 'setNull'

type FieldOf<Row> = Path.Fields<Row>[keyof Path.Fields<Row>]
export type KeyFields<Row> = FieldOf<Row> | readonly [FieldOf<Row>, ...FieldOf<Row>[]]
export type KeySelector<Row> = (row: Path.Fields<Row>) => KeyFields<Row>
/** @deprecated */ export interface RelationOptions<Row> {
  readonly cardinality?: Cardinality
  readonly foreignKey?: KeySelector<Row>
  readonly onDelete?: OnDelete
}

type ValueTypesOf<Sel> =
  Sel extends Path.Expr<any, infer V>
    ? readonly [NonNullable<V>]
    : Sel extends readonly [infer H, ...infer T]
      ? readonly [H extends Path.Expr<any, infer V> ? NonNullable<V> : never, ...ValueTypesOf<T>]
      : readonly []

type KeyMismatch<B, K> = {
  readonly __error: 'by field types do not match key field types (brands included)'
  readonly expected: ValueTypesOf<K>
  readonly got: ValueTypesOf<B>
}

type MatchingBy<B, K> = [ValueTypesOf<B>] extends [ValueTypesOf<K>]
  ? [ValueTypesOf<K>] extends [ValueTypesOf<B>]
    ? B
    : KeyMismatch<B, K>
  : KeyMismatch<B, K>

const relationProto = /*#__PURE__*/ (() => ({
  [RelationTypeId]: relationRecord,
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

/** A typed reference from rows of `From` (holding `by`) to rows of `To` (holding `key`). */
export interface Relation<out To, out From> extends Pipeable.Pipeable {
  readonly [RelationTypeId]: RelationVariance<To, From>
  readonly _tag: 'Relation'
  readonly name: string
  /** Unique `Symbol` under which `withRows` attaches `{ rows, whole }`. */
  readonly slot: symbol
  readonly from: Schema.Codec<From>
  readonly to: Schema.Codec<To>
  readonly by: ReadonlyArray<string>
  readonly key: ReadonlyArray<string>
  /** @deprecated */ readonly row: Schema.Codec<From>
  /** @deprecated */ readonly foreignKey?: string | ReadonlyArray<string>
  /** @deprecated */ readonly parentKey?: string | ReadonlyArray<string>
  /** @deprecated */ readonly cardinality?: Cardinality
  /** @deprecated */ readonly onDelete?: OnDelete
}

/** A `Relation<To, From>` backed by a model-held list of `From` rows. */
export interface ListRelation<out To, out From, in EL> {
  readonly [RelationTypeId]: RelationVariance<To, From>
  readonly _tag: 'ListRelation'
  readonly relation: Relation<To, From>
  readonly list: Expr<EL, ReadonlyArray<unknown> | null>
}

/** A slot/table-backed `Relation`, a model-held `ListRelation` from `Relation.over`, or a `ScopedRelation`. */
export type RelationSource<To, From, EL = unknown> = (
  | Relation<To, From>
  | ListRelation<To, From, EL>
  | ScopedRelation<To, From, EL>
) & { readonly [RelationTypeId]: RelationVariance<To, From> }

/**
 * Any relation. A function of your own over any relation takes
 * `R extends Relation.Top`, states its other arguments with `ToOf<R>` and
 * `FromOf<R>`, and reaches a typed reader through `Relation.parts`.
 */
export type Top = Relation<unknown, unknown>

/** Any relation source: a relation, one bound to a list, or a scoped one, over any environment. */
export type SourceTop =
  | Top
  | ListRelation<unknown, unknown, never>
  | ScopedRelation<unknown, unknown, never>

/** A relation typed as `Relation<To, From>`, its ends read back from its record. */
export type Parts<R extends Top> = Relation<ToOf<R>, FromOf<R>>

/** The relation, typed as `Relation<To, From>` with its ends read from its record. An identity. */
export const parts = <R extends Top>(relation: R): Parts<R> =>
  // cast: the record is written by the only maker of a relation, so its ends are the relation's own.
  relation as unknown as Parts<R>

const legacyRelations = new WeakSet<object>()
const inverses = new WeakMap<object, Relation<any, any>>()

const asList = (f: string | ReadonlyArray<string>): ReadonlyArray<string> =>
  freeze(typeof f === 'string' ? [f] : [...f])

/** The one maker of a relation: frozen, since a term that asks about its rows holds the relation itself. */
const createRel = <To, From>(
  name: string,
  from: Schema.Top,
  extra: Record<string, unknown>,
): Relation<To, From> => {
  const fromCodec = from as Schema.Codec<From, unknown, unknown, unknown>
  const relation = Object.assign(Object.create(relationProto) as Relation<To, From>, {
    _tag: 'Relation' as const,
    ...relationRef(name),
    from: fromCodec,
    row: fromCodec,
    ...extra,
  })
  return made('relation', relation)
}

const buildTyped = <To, From>(
  name: string,
  from: Schema.Top,
  to: Schema.Top,
  by: ReadonlyArray<string>,
  key: ReadonlyArray<string>,
): Relation<To, From> =>
  createRel(name, from, {
    to: to as Schema.Codec<To, unknown, unknown, unknown>,
    by,
    key,
    foreignKey: by.length === 1 ? by[0]! : by,
    parentKey: key.length === 1 ? key[0]! : key,
  })

const asLegacy = <Row>(
  name: string,
  row: Schema.Top,
  p: {
    readonly cardinality?: Cardinality | undefined
    readonly foreignKey?: string | ReadonlyArray<string> | undefined
    readonly parentKey?: string | ReadonlyArray<string> | undefined
    readonly onDelete?: OnDelete | undefined
  },
): Relation<any, Row> => {
  const extra: Record<string, unknown> = {
    to: undefined,
    by: p.foreignKey === undefined ? [] : asList(p.foreignKey),
    key: p.parentKey === undefined ? [] : asList(p.parentKey),
  }
  for (const k of ['cardinality', 'foreignKey', 'parentKey', 'onDelete'] as const) {
    if (p[k] !== undefined) extra[k] = p[k]
  }
  const rel = createRel<any, Row>(name, row, extra)
  legacyRelations.add(rel)
  return rel
}

/** @deprecated Use `Relation.define`. */
export const make = <S extends Schema.Top>(
  name: string,
  row: S,
  options?: RelationOptions<S['Type']>,
): Relation<any, S['Type']> =>
  asLegacy(name, row, {
    cardinality: options?.cardinality,
    foreignKey:
      options?.foreignKey === undefined
        ? undefined
        : fieldsOf(Option.some(row.ast), options.foreignKey, `Relation.make("${name}")`),
    onDelete: options?.onDelete,
  })

/** @deprecated */
export function define<P extends Schema.Top, C extends Schema.Top>(config: {
  readonly name: string
  readonly parent: P
  readonly child: C
  readonly foreignKey: KeySelector<C['Type']>
  readonly parentKey?: KeySelector<P['Type']>
  readonly cardinality?: Cardinality
  readonly onDelete?: OnDelete
}): Relation<any, C['Type']>
/** Declare a typed two-ended relation (`from`/`by` -> `to`/`key`). */
export function define<
  F extends Schema.Top,
  T extends Schema.Top,
  const B extends KeyFields<F['Type']>,
  const K extends KeyFields<T['Type']>,
>(config: {
  readonly name: string
  readonly from: F
  readonly to: T
  readonly key: (to: Path.Fields<T['Type']>) => K
  readonly by: (from: Path.Fields<F['Type']>) => B & MatchingBy<B, NoInfer<K>>
}): Relation<T['Type'], F['Type']>
export function define(config: Record<string, any>): Relation<any, any> {
  const at = `Relation.define("${config.name}")`
  if (
    config.from !== undefined &&
    config.to !== undefined &&
    config.by !== undefined &&
    config.key !== undefined
  ) {
    const by = asList(fieldsOf(Option.some(config.from.ast), config.by, at))
    const key = asList(fieldsOf(Option.some(config.to.ast), config.key, at))
    assertDeclared(config.from.ast, by, 'from', at)
    assertDeclared(config.to.ast, key, 'to', at)
    if (by.length !== key.length)
      throw new Error(`[metakit] ${at}: by has ${by.length} column(s) but key has ${key.length}.`)
    assertCompatibleFields(config.from.ast, config.to.ast, by, key, at)
    return buildTyped(config.name, config.from, config.to, by, key)
  }
  const foreignKey = fieldsOf(Option.some(config.child.ast), config.foreignKey, at)
  const parentKey =
    config.parentKey === undefined
      ? undefined
      : fieldsOf(Option.some(config.parent.ast), config.parentKey, at)
  const fk = asList(foreignKey)
  const pk = parentKey === undefined ? ['id'] : asList(parentKey)
  if (fk.length !== pk.length)
    throw new Error(
      `[metakit] ${at}: foreignKey has ${fk.length} column(s) but parentKey has ${pk.length}.`,
    )
  return asLegacy(config.name, config.child, {
    cardinality: config.cardinality,
    foreignKey,
    parentKey,
    onDelete: config.onDelete,
  })
}

const assertTyped = (rel: Relation<any, any>, at: string): void => {
  if (legacyRelations.has(rel))
    throw new Error(`[metakit] ${at}("${rel.name}"): requires Relation.define.`)
}

/** Reverse `relation` (`from` ↔ `to`, `by` ↔ `key`). */
export const inverse = <To, From>(
  relation: Relation<To, From>,
  options?: { readonly name?: string },
): Relation<From, To> => {
  assertTyped(relation, 'Relation.inverse')
  const customName = options?.name
  if (customName === undefined) {
    const cached = inverses.get(relation)
    if (cached !== undefined) return cached as Relation<From, To>
  }
  const name =
    customName ??
    (relation.name.endsWith(':inverse') ? relation.name.slice(0, -8) : `${relation.name}:inverse`)
  const reversed = buildTyped<From, To>(name, relation.to, relation.from, relation.key, relation.by)
  if (customName === undefined) {
    inverses.set(relation, reversed)
    inverses.set(reversed, relation)
  }
  return reversed
}

/** Bind `relation` to a model-held list of `From` rows (`RowsOver.List`). */
export const over = <To, From, EL>(
  relation: Relation<To, From>,
  list: ExprInput<EL, ReadonlyArray<Path.ReadOf<From>> | null>,
): ListRelation<To, From, EL> => {
  assertTyped(relation, 'Relation.over')
  return {
    [RelationTypeId]: relationRecord,
    _tag: 'ListRelation',
    relation,
    list: wrap(toNode(list)),
  }
}

/**
 * `row` with the rows `relation` reaches from it, for a fold over that
 * relation to read (`whole` defaults to `true`). They are what the reader is
 * told about the row, not data it holds: no equality compares them, and a row
 * written whole leaves them out.
 */
export const withRows = <Target extends To, To extends object, From>(
  row: Target,
  relation: Relation<To, From>,
  rows: ReadonlyArray<From>,
  options?: { readonly whole?: boolean },
): Target => {
  return withRelated(row, relation, rows, options?.whole ?? true)
}

type FoldParts<From> = {
  readonly test?: ((each: Each<From>) => unknown) | undefined
  readonly value?: ((each: Each<From>) => unknown) | undefined
  readonly op?: Node.ForeignOp | undefined
}

const fieldOfNode = (
  target: Node.Node,
  field: string,
  fallbackAst: Option.Option<SchemaAST.AST>,
): Node.Node => {
  if (!Node.$is('Path')(target))
    return Node.Call({ op: getOp, args: [target, Node.Lit({ value: field })] })
  const ast = fieldAst(
    Option.orElse(target.ast, () => fallbackAst),
    field,
  )
  return Node.Path({
    segments: [...target.segments, field],
    ast,
    ...(target.bound === undefined ? {} : { bound: target.bound }),
    ...(target.root === undefined ? {} : { root: target.root }),
    ...joinedReadForms(Node.formsAlong(target), [field], ast),
  })
}

const foldOverList = <To, From, EL>(
  fold: Node.Fold,
  of: Node.Node,
  source: ListRelation<To, From, EL>,
  parts: FoldParts<From>,
  scope?: FoldScope,
): Node.Node => {
  const { relation, list } = source,
    name = `Relation.${fold.id}`,
    binder = Node.binder()
  const fromAst = Option.some(relation.from.ast),
    toAst = Option.some(relation.to.ast)
  const call = (op: Node.AnyOp, ...args: ReadonlyArray<Node.Node>) => Node.Call({ op, args })
  const joinChecks = relation.by.map((byField, i) => {
    const keyAst = fieldAst(fromAst, byField)
    const eachKey = Node.Path({
      segments: [byField],
      ast: keyAst,
      bound: binder,
      ...readForms([byField], keyAst),
    })
    const ofKey = fieldOfNode(of, relation.key[i]!, toAst)
    const keyPresent = call(notOp, call(isNullOp, ofKey))
    const keyEqual = call(isOp, eachKey, ofKey)
    return call(andOp, keyPresent, keyEqual)
  })
  const joinMatch = joinChecks.reduce((a, b) => call(andOp, a, b))
  const build = (fn: (each: Each<From>) => unknown) =>
    bodyOf(fromAst, fn as (each: Each<unknown>) => unknown, name, binder)
  const innerWhere = scopedWhere(
    fold,
    binder,
    Option.map(Option.fromUndefinedOr(parts.test), build),
    scope,
  )
  const whereNode = Option.match(innerWhere, {
    onNone: () => joinMatch,
    onSome: body =>
      Node.If({
        cond: joinMatch,
        then: body,
        otherwise: Node.Lit({ value: fold.id === 'every' }),
      }),
  })
  const rowsNode = Node.Rows({
    fold,
    over: Node.RowsOver.List({ list: nodeOf(list) }),
    where: Option.some(whereNode),
    value: Option.map(Option.fromUndefinedOr(parts.value), build),
    set: [],
    ...(parts.op === undefined ? {} : { op: parts.op }),
    binder,
  })
  if (scope !== undefined) Node.foldScopes.set(rowsNode, scope)
  return Node.If({
    cond: Node.Call({ op: isNullOp, args: [of] }),
    then: Node.Lit({ value: null }),
    otherwise: rowsNode,
  })
}

const foldOverRelated = <To, From>(
  fold: Node.Fold,
  row: Node.Node,
  relation: Relation<To, From>,
  parts: FoldParts<From>,
  scope?: FoldScope,
): Node.Node => {
  const name = `Relation.${fold.id}`,
    binder = Node.binder()
  const build = (fn: (each: Each<From>) => unknown) =>
    bodyOf(Option.some(relation.from.ast), fn as (each: Each<unknown>) => unknown, name, binder)
  const rowsNode = Node.Rows({
    fold,
    over: Node.RowsOver.Related({ of: row, relation }),
    where: scopedWhere(fold, binder, Option.map(Option.fromUndefinedOr(parts.test), build), scope),
    value: Option.map(Option.fromUndefinedOr(parts.value), build),
    set: [],
    ...(parts.op === undefined ? {} : { op: parts.op }),
    binder,
  })
  if (scope !== undefined) Node.foldScopes.set(rowsNode, scope)
  return rowsNode
}

const related = <To, From, EL>(
  fold: Node.Fold,
  of: ExprInput<never, unknown>,
  source: RelationSource<To, From, EL>,
  parts: FoldParts<From>,
): Node.Node => {
  const row = toNode(of)
  return Match.valueTags(source, {
    ListRelation: list => foldOverList(fold, row, list, parts),
    Relation: rel => foldOverRelated(fold, row, rel, parts),
    ScopedRelation: scoped =>
      Match.valueTags(scoped.source, {
        ListRelation: list => foldOverList(fold, row, list, parts, scoped.scope),
        Relation: rel => foldOverRelated(fold, row, rel, parts, scoped.scope),
      }),
  })
}

type Test<From, ER> = (each: Each<From>) => ExprInput<ER, boolean | null>

type Quantified = <EO, O extends Path.Read<To> | null, To extends object, From, ER, EL = unknown>(
  of: ExprInput<EO, O>,
  relation: RelationSource<To, From, EL>,
  test: Test<From, ER>,
) => Expr<EO & EL & ER, boolean | NullIn<O>>

const quantified =
  (fold: Node.Fold): Quantified =>
  (of, relation, test) =>
    wrap(related(fold, of, relation, { test }))

/** Whether some related row passes `test`: false over none. */
export const any: Quantified = quantified(anyFold)
/** Whether every related row passes `test`: true over none; a null test fails. */
export const every: Quantified = quantified(everyFold)

/** Count of related rows, or those passing `test`. */
export const count = <
  EO,
  O extends Path.Read<To> | null,
  To extends object,
  From,
  ER = unknown,
  EL = unknown,
>(
  of: ExprInput<EO, O>,
  relation: RelationSource<To, From, EL>,
  test?: Test<From, ER>,
): Expr<EO & EL & ER, number | NullIn<O>> => wrap(related(countFold, of, relation, { test }))

type Numeric<Result> = <
  EO,
  O extends Path.Read<To> | null,
  To extends object,
  From,
  EV,
  ER = unknown,
  EL = unknown,
>(
  of: ExprInput<EO, O>,
  relation: RelationSource<To, From, EL>,
  value: (each: Each<From>) => ExprInput<EV, number | null>,
  test?: Test<From, ER>,
) => Expr<EO & EL & EV & ER, Result | NullIn<O>>

const numeric =
  <R>(fold: Node.Fold): Numeric<R> =>
  (of, relation, value, test) =>
    wrap(related(fold, of, relation, { value, test }))

/** Sum of `value` over matching related rows: 0 over none. */
export const sum: Numeric<number> = numeric(sumFold)
/** Minimum of `value` over matching related rows: null over none. */
export const min: Numeric<number | null> = numeric(minFold)
/** Maximum of `value` over matching related rows: null over none. */
export const max: Numeric<number | null> = numeric(maxFold)

/** Comparable scalar for `countDistinct`. */
export type DistinctValue = string | number | boolean

/** Value at unique matching related row: null on 0, refuses `'ambiguous'` on >1. */
export const the = <
  EO,
  O extends Path.Read<To> | null,
  To extends object,
  From,
  EV,
  V,
  ER = unknown,
  EL = unknown,
>(
  of: ExprInput<EO, O>,
  relation: RelationSource<To, From, EL>,
  value: (each: Each<From>) => ExprInput<EV, V>,
  test?: Test<From, ER>,
): Expr<EO & EL & EV & ER, V | null> => wrap(related(theFold, of, relation, { value, test }))

/** Count of distinct non-null values over matching related rows: 0 over none. */
export const countDistinct = <
  EO,
  O extends Path.Read<To> | null,
  To extends object,
  From,
  EV,
  V extends DistinctValue | null,
  ER = unknown,
  EL = unknown,
>(
  of: ExprInput<EO, O>,
  relation: RelationSource<To, From, EL>,
  value: (each: Each<From>) => ExprInput<EV, V>,
  test?: Test<From, ER>,
): Expr<EO & EL & EV & ER, number | NullIn<O>> =>
  wrap(related(countDistinctFold, of, relation, { value, test }))

/** Fold `value` over matching related rows using a commutative-monoid `op`. */
export const reduce = <
  EO,
  O extends Path.Read<To> | null,
  To extends object,
  From,
  Op extends CommutativeMonoid,
  EV,
  ER = unknown,
  EL = unknown,
>(
  of: ExprInput<EO, O>,
  relation: RelationSource<To, From, EL>,
  op: Op,
  value: (
    each: Each<From>,
  ) => ExprInput<EV, Path.Read<Schema.Schema.Type<Op['descriptor']['result']>> | null>,
  test?: Test<From, ER>,
): Expr<
  EO & EL & EV & ER,
  Path.Read<Schema.Schema.Type<Op['descriptor']['result']>> | NullIn<O>
> => {
  assertCommutativeMonoid(op.descriptor, 'Relation.reduce')
  return wrap(related(reduceFold, of, relation, { op: op.descriptor, value, test }))
}
