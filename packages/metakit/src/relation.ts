/** Two-ended typed relations (`@doeixd/metakit/relation`): pure value module (no reader imports). */
import { Option, Pipeable, SchemaAST } from 'effect'
import type { Schema } from 'effect'
import { domainOfAst } from './domain/annotation.js'
import { fieldsOf } from './fieldSelector.js'
import * as Path from './path.js'
import type { Expr } from './path.js'
import { schemaOf } from './pathSchema.js'
import * as Node from './node.js'
import { assertCommutativeMonoid, bodyOf, type CommutativeMonoid, type Each } from './ops/arr.js'
import { andOp, notOp } from './ops/bool.js'
import { toNode, wrap, type ExprInput, type NullIn } from './ops/core.js'
import { isOp } from './ops/eq.js'
import {
  anyFold,
  countFold,
  everyFold,
  maxFold,
  minFold,
  reduceFold,
  sumFold,
} from './ops/folds.js'
import { isNullOp } from './ops/optOps.js'
import { readsOfNode } from './ops/reads.js'
import { getOp } from './ops/recGet.js'
import { present } from './schemaAdmits.js'

/** @deprecated */
export type Cardinality = 'one' | 'optional' | 'many'
/** @deprecated */
export type OnDelete = 'restrict' | 'cascade' | 'setNull'

type FieldOf<Row> = Path.Fields<Row>[keyof Path.Fields<Row>]

/** A field of `Row`, or a non-empty tuple of its fields for a composite key. */
export type KeyFields<Row> = FieldOf<Row> | readonly [FieldOf<Row>, ...FieldOf<Row>[]]

/** Picks the key of `Row`: `r => r.authorId` or `r => [r.tenantId, r.roomCode]`. */
export type KeySelector<Row> = (row: Path.Fields<Row>) => KeyFields<Row>

/** @deprecated */
export interface RelationOptions<Row> {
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
export interface Relation<To, From = unknown> extends Pipeable.Pipeable {
  readonly _tag: 'Relation'
  readonly name: string
  /** Unique enumerable `Symbol` under which `withRows` attaches `{ rows, whole }`. */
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
export interface ListRelation<To, From, EL> {
  readonly _tag: 'ListRelation'
  readonly relation: Relation<To, From>
  readonly list: Expr<EL, ReadonlyArray<From> | null>
}

/** A slot/table-backed `Relation` or a model-held `ListRelation` from `Relation.over`. */
export type RelationSource<To, From, EL = unknown> = Relation<To, From> | ListRelation<To, From, EL>

const legacyRelations = new WeakSet<object>()
const inverses = new WeakMap<object, Relation<any, any>>()

const asList = (f: string | ReadonlyArray<string>): ReadonlyArray<string> =>
  typeof f === 'string' ? [f] : f

const memberKind = (m: SchemaAST.AST): string | undefined => {
  if (SchemaAST.isString(m)) return 'string'
  if (SchemaAST.isNumber(m)) return 'number'
  if (SchemaAST.isBoolean(m)) return 'boolean'
  if (SchemaAST.isLiteral(m)) return typeof m.literal
  if (SchemaAST.isObjects(m)) return 'object'
  return SchemaAST.isArrays(m) ? 'array' : undefined
}

const scalarKind = (ms: ReadonlyArray<SchemaAST.AST>): string | undefined => {
  if (ms.length === 0) return undefined
  const first = memberKind(ms[0]!)
  return first !== undefined && ms.every(m => memberKind(m) === first) ? first : undefined
}

const idEntityOf = (ms: ReadonlyArray<SchemaAST.AST>): Option.Option<string> => {
  let entity: string | undefined
  for (const m of ms) {
    const d = domainOfAst(m)
    if (Option.isNone(d) || d.value.kind !== 'id') return Option.none()
    if (entity === undefined) entity = d.value.entity
    else if (entity !== d.value.entity) return Option.none()
  }
  return entity === undefined ? Option.none() : Option.some(entity)
}

const fieldAst = (ast: Option.Option<SchemaAST.AST>, name: string): Option.Option<SchemaAST.AST> =>
  Option.flatMap(ast, cur => Option.map(schemaOf(cur).field(name), child => child.ast))

const assertDeclared = (
  ast: SchemaAST.AST,
  fields: ReadonlyArray<string>,
  side: 'from' | 'to',
  at: string,
): void => {
  const declared = Path.declaredFields(Option.some(ast))
  if (Option.isNone(declared)) return
  for (const f of fields)
    if (!declared.value.has(f))
      throw new Error(`[metakit] ${at}: ${side} Schema has no field "${f}".`)
}

const assertCompatibleFields = (
  fromAst: SchemaAST.AST,
  toAst: SchemaAST.AST,
  by: ReadonlyArray<string>,
  key: ReadonlyArray<string>,
  at: string,
): void => {
  for (let i = 0; i < by.length; i++) {
    const byName = by[i]!,
      keyName = key[i]!
    const bAst = fieldAst(Option.some(fromAst), byName),
      kAst = fieldAst(Option.some(toAst), keyName)
    if (Option.isNone(bAst) || Option.isNone(kAst)) continue
    const bMs = present(bAst.value),
      kMs = present(kAst.value)
    const byKind = scalarKind(bMs),
      keyKind = scalarKind(kMs)
    if (byKind !== undefined && keyKind !== undefined && byKind !== keyKind) {
      throw new Error(
        `[metakit] ${at}: by field "${byName}" (${byKind}) does not match key field "${keyName}" (${keyKind}).`,
      )
    }
    const byId = idEntityOf(bMs),
      keyId = idEntityOf(kMs)
    if (Option.isSome(byId) || Option.isSome(keyId)) {
      if (Option.isSome(byId) && Option.isSome(keyId) && byId.value !== keyId.value) {
        throw new Error(
          `[metakit] ${at}: by field "${byName}" (Id "${byId.value}") does not match key field "${keyName}" (Id "${keyId.value}").`,
        )
      }
      if (Option.isSome(byId) !== Option.isSome(keyId)) {
        throw new Error(
          `[metakit] ${at}: by field "${byName}" and key field "${keyName}" do not share the same Id brand.`,
        )
      }
    }
  }
}

const createRel = <To, From>(
  name: string,
  from: Schema.Top,
  extra: Record<string, unknown>,
): Relation<To, From> => {
  const fromCodec = from as Schema.Codec<From, unknown, unknown, unknown>
  return Object.assign(Object.create(relationProto) as Relation<To, From>, {
    _tag: 'Relation' as const,
    name,
    slot: Symbol(name),
    from: fromCodec,
    row: fromCodec,
    ...extra,
  })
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

/** @deprecated Use `Relation.define({ name, from, by, to, key })`. */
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

/** @deprecated Use `Relation.define({ name, from, by, to, key })`. */
export function define<Parent extends Schema.Top, Child extends Schema.Top>(config: {
  readonly name: string
  readonly parent: Parent
  readonly child: Child
  readonly foreignKey: KeySelector<Child['Type']>
  readonly parentKey?: KeySelector<Parent['Type']>
  readonly cardinality?: Cardinality
  readonly onDelete?: OnDelete
}): Relation<any, Child['Type']>
/** Declare a typed two-ended relation from `from` rows (holding `by`) to `to` rows (holding `key`). */
export function define<
  From extends Schema.Top,
  To extends Schema.Top,
  const BySel extends KeyFields<From['Type']>,
  const KeySel extends KeyFields<To['Type']>,
>(config: {
  readonly name: string
  readonly from: From
  readonly to: To
  readonly key: (to: Path.Fields<To['Type']>) => KeySel
  readonly by: (from: Path.Fields<From['Type']>) => BySel & MatchingBy<BySel, NoInfer<KeySel>>
}): Relation<To['Type'], From['Type']>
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

/** Reverse `relation` (`from` ↔ `to`, `by` ↔ `key`), memoizing `inverse(inverse(r)) === r`. */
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
  list: ExprInput<EL, ReadonlyArray<From> | null>,
): ListRelation<To, From, EL> => {
  assertTyped(relation, 'Relation.over')
  return { _tag: 'ListRelation', relation, list: wrap(toNode(list)) }
}

/** Attach related rows to `row` under `relation.slot` (`whole` defaults to `true`). */
export const withRows = <Target extends To, To extends object, From>(
  row: Target,
  relation: Relation<To, From>,
  rows: ReadonlyArray<From>,
  options?: { readonly whole?: boolean },
): Target => {
  const key: PropertyKey = legacyRelations.has(relation)
    ? Node.relatedSegment(relation.name)
    : relation.slot
  return { ...row, [key]: { rows, whole: options?.whole ?? true } } as Target
}

type FoldParts<From> = {
  readonly test?: ((each: Each<From>) => unknown) | undefined
  readonly value?: ((each: Each<From>) => unknown) | undefined
  readonly op?: Node.ForeignOp | undefined
}

const bodyOver = <To, From>(
  of: Node.Node,
  relation: Relation<To, From>,
  build: (each: Each<From>) => unknown,
  name: string,
  binder: Node.Binder,
): Node.Node => {
  const body = bodyOf(
    Option.some(relation.from.ast),
    build as (each: Each<unknown>) => unknown,
    name,
    binder,
  )
  const slice = Node.$is('Path')(of) ? of.segments[0] : undefined
  const own = Option.getOrElse(readsOfNode(body), () => []).find(
    s => slice !== undefined && s[0] === slice,
  )
  if (own !== undefined)
    throw new Error(
      `[metakit] ${name}: a body over ${relation.name} reads "${own.join('.')}", in the slice of the row it is asked of; SQL carries no second row`,
    )
  return body
}

const fieldOfNode = (
  target: Node.Node,
  field: string,
  fallbackAst: Option.Option<SchemaAST.AST>,
): Node.Node =>
  Node.$is('Path')(target)
    ? Node.Path({
        segments: [...target.segments, field],
        ast: fieldAst(
          Option.orElse(target.ast, () => fallbackAst),
          field,
        ),
        ...(target.bound === undefined ? {} : { bound: target.bound }),
        ...(target.root === undefined ? {} : { root: target.root }),
      })
    : Node.Call({ op: getOp, args: [target, Node.Lit({ value: field })] })

const foldOverList = <To, From, EL>(
  fold: Node.Fold,
  of: Node.Node,
  source: ListRelation<To, From, EL>,
  parts: FoldParts<From>,
): Node.Node => {
  const { relation, list } = source,
    name = `Relation.${fold.id}`,
    binder = Node.binder()
  const fromAst = Option.some(relation.from.ast),
    toAst = Option.some(relation.to.ast)
  const call = (op: Node.AnyOp, ...args: ReadonlyArray<Node.Node>) => Node.Call({ op, args })
  const joinChecks = relation.by.map((byField, i) => {
    const eachKey = Node.Path({
      segments: [byField],
      ast: fieldAst(fromAst, byField),
      bound: binder,
    })
    const ofKey = fieldOfNode(of, relation.key[i]!, toAst)
    const keyPresent = call(notOp, call(isNullOp, ofKey))
    const keyEqual = call(isOp, eachKey, ofKey)
    return call(andOp, keyPresent, keyEqual)
  })
  const joinMatch = joinChecks.reduce((a, b) => call(andOp, a, b))
  const build = (fn: (each: Each<From>) => unknown) =>
    bodyOf(fromAst, fn as (each: Each<unknown>) => unknown, name, binder)
  const whereNode =
    parts.test === undefined
      ? joinMatch
      : Node.If({
          cond: joinMatch,
          then: build(parts.test),
          otherwise: Node.Lit({ value: fold.id === 'every' }),
        })
  const rowsNode = Node.Rows({
    fold,
    over: Node.RowsOver.List({ list: list.node }),
    where: Option.some(whereNode),
    value: Option.map(Option.fromUndefinedOr(parts.value), build),
    set: [],
    ...(parts.op === undefined ? {} : { op: parts.op }),
    binder,
  })
  return Node.If({
    cond: Node.Call({ op: isNullOp, args: [of] }),
    then: Node.Lit({ value: null }),
    otherwise: rowsNode,
  })
}

const related = <To, From, EL>(
  fold: Node.Fold,
  of: ExprInput<never, object | null>,
  source: RelationSource<To, From, EL>,
  parts: FoldParts<From>,
): Node.Node => {
  const row = toNode(of)
  if (source._tag === 'ListRelation') return foldOverList(fold, row, source, parts)
  const relation = source,
    name = `Relation.${fold.id}`,
    binder = Node.binder()
  const build = (fn: (each: Each<From>) => unknown) => bodyOver(row, relation, fn, name, binder)
  return Node.Rows({
    fold,
    over: Node.RowsOver.Related({
      of: row,
      relation: relation.name,
      ...(legacyRelations.has(relation) ? {} : { ref: relation }),
      ...(relation.cardinality === undefined ? {} : { cardinality: relation.cardinality }),
    }),
    where: Option.map(Option.fromUndefinedOr(parts.test), build),
    value: Option.map(Option.fromUndefinedOr(parts.value), build),
    set: [],
    ...(parts.op === undefined ? {} : { op: parts.op }),
    binder,
  })
}

type Test<From, ER> = (each: Each<From>) => ExprInput<ER, boolean | null>

type Quantified = <EO, O extends To | null, To extends object, From, ER, EL = unknown>(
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
export const count = <EO, O extends To | null, To extends object, From, ER = unknown, EL = unknown>(
  of: ExprInput<EO, O>,
  relation: RelationSource<To, From, EL>,
  test?: Test<From, ER>,
): Expr<EO & EL & ER, number | NullIn<O>> => wrap(related(countFold, of, relation, { test }))

type Numeric<Result> = <
  EO,
  O extends To | null,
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

/** Fold `value` over matching related rows using a commutative-monoid `op`. */
export const reduce = <
  EO,
  O extends To | null,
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
  value: (each: Each<From>) => ExprInput<EV, Schema.Schema.Type<Op['descriptor']['result']> | null>,
  test?: Test<From, ER>,
): Expr<EO & EL & EV & ER, Schema.Schema.Type<Op['descriptor']['result']> | NullIn<O>> => {
  assertCommutativeMonoid(op.descriptor, 'Relation.reduce')
  return wrap(related(reduceFold, of, relation, { op: op.descriptor, value, test }))
}
