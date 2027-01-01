/**
 * What `For` iterates, known when the term is built: constant tables
 * (`For.table`), fixed `Schema.Tuple` expressions, literal integer ranges
 * (`For.range`) and `Schema.Struct` fields (`For.fields`), the types that
 * say what a body is given for each, and the positions a source resolves to.
 * `for.ts` expands them and re-exports what `For` offers.
 */
import { Option, SchemaAST } from 'effect'
import { DEFAULT_LIMITS } from '../artifactLimits.js'
import { ForOriginSource, type ForCombination } from '../forOrigin.js'
import { literalValue } from '../literalValue.js'
import { isAuthentic, made } from '../made.js'
import * as Node from '../node.js'
import * as Path from '../path.js'
import type { Expr } from '../path.js'
import { membersDroppingChecks } from '../absenceShape.js'
import * as ArrIndex from './arrIndex.js'
import { nodeOf, isExpr } from './core.js'
import { mayReadNone } from '../readsNone.js'

export const ForRangeTypeId: unique symbol = Symbol('metakit/ForRange')
export const ForFieldsTypeId: unique symbol = Symbol('metakit/ForFields')
export const ForTableTypeId: unique symbol = Symbol('metakit/ForTable')

/** A constant table with the name the printer gives it, built by `For.table`. */
export interface ForTable<T extends ReadonlyArray<unknown>> {
  readonly [ForTableTypeId]: true
  readonly name: string
  readonly values: T
}

/** A static inclusive integer range `[start, end]` built by `For.range`. */
export interface ForRange<Start extends number, End extends number> {
  readonly [ForRangeTypeId]: true
  readonly start: Start
  readonly end: End
}

/** Declared fields of a `Schema.Struct` path built by `For.fields`. */
export interface ForFields<in Env, out A extends Readonly<Record<string, unknown>>> {
  readonly [ForFieldsTypeId]: {
    readonly env: (env: Env) => void
    readonly record: () => A
  }
  readonly path: Path.Path<Env, A>
  readonly entries: ReadonlyArray<{
    readonly name: string
    readonly each: Path.PathAccessor<Env, unknown>
  }>
  readonly label: string
}

/** Only a literal integer number; rejects widened `number`. */
type LiteralInt<N extends number> = number extends N ? never : N

/** Build the union of `{ each, index }` pairs for small non-negative inclusive ranges `0..64`. */
type BuildRange<
  Start extends number,
  End extends number,
  Cursor extends ReadonlyArray<unknown> = [],
  Started extends boolean = false,
  Idx extends ReadonlyArray<unknown> = [],
  Acc = never,
> = Cursor['length'] extends 65
  ? { readonly each: number; readonly index: number }
  : Started extends true
    ? Cursor['length'] extends End
      ? Acc | { readonly each: Cursor['length']; readonly index: Idx['length'] }
      : BuildRange<
          Start,
          End,
          [...Cursor, unknown],
          true,
          [...Idx, unknown],
          Acc | { readonly each: Cursor['length']; readonly index: Idx['length'] }
        >
    : Cursor['length'] extends Start
      ? Cursor['length'] extends End
        ? { readonly each: Cursor['length']; readonly index: 0 }
        : BuildRange<
            Start,
            End,
            [...Cursor, unknown],
            true,
            [unknown],
            { readonly each: Cursor['length']; readonly index: 0 }
          >
      : BuildRange<Start, End, [...Cursor, unknown], false, [], never>

type ConstantEntries<T extends ReadonlyArray<unknown>> = T extends unknown
  ? number extends T['length']
    ? { readonly each: T[number]; readonly index: number }
    : {
        [I in keyof T & `${number}`]: {
          readonly each: T[I]
          readonly index: I extends `${infer N extends number}` ? N : never
        }
      }[keyof T & `${number}`]
  : never

type TupleExprEntries<Env, T extends ReadonlyArray<unknown>, Null> = number extends T['length']
  ? never
  : {
      [I in keyof T & `${number}`]: {
        readonly each: Expr<Env, T[I] | Null>
        readonly index: I extends `${infer N extends number}` ? N : never
      }
    }[keyof T & `${number}`]

type FieldsEntries<Env, A> = {
  [K in keyof A & string]: {
    readonly name: K
    readonly each: Path.PathAccessor<Env, A[K]>
  }
}[keyof A & string]

/** Any source accepted by `For` combinations. */
export type ForSource =
  | ForRange<number, number>
  | ForFields<never, Readonly<Record<string, unknown>>>
  | ForTable<ReadonlyArray<unknown>>
  | ReadonlyArray<unknown>
  | Expr<never, ReadonlyArray<unknown> | null>

/** Reject `Schema.Array` and `Schema.TupleWithRest` expressions at the type level. */
export type CheckSource<S> = S extends ForRange<number, number> | ForTable<ReadonlyArray<unknown>>
  ? S
  : S extends ForFields<never, Readonly<Record<string, unknown>>>
    ? S
    : S extends Expr<never, infer A>
      ? NonNullable<A> extends ReadonlyArray<unknown>
        ? number extends NonNullable<A>['length']
          ? never
          : S
        : never
      : S extends ReadonlyArray<unknown>
        ? S
        : never

/** The argument passed to a `For` body for each position of `S`. */
export type ForEntry<S> =
  S extends ForRange<infer Start, infer End>
    ? BuildRange<Start, End>
    : S extends ForTable<infer T>
      ? ConstantEntries<T>
      : S extends ForFields<infer Env, infer A>
        ? FieldsEntries<Env, A>
        : S extends Expr<infer Env, infer A>
          ? NonNullable<A> extends ReadonlyArray<unknown>
            ? TupleExprEntries<Env, NonNullable<A>, null extends A ? null : never>
            : never
          : S extends ReadonlyArray<unknown>
            ? ConstantEntries<S>
            : never

/** The environment required by iterating `S`. */
export type ForEnv<S> =
  S extends ForRange<number, number>
    ? unknown
    : S extends ForFields<infer Env, Readonly<Record<string, unknown>>>
      ? Env
      : S extends Expr<infer Env, unknown>
        ? Env
        : unknown

/** Constrain `For.fields` to paths whose value is a non-array, non-index-signature struct. */
type StructPath<P> =
  P extends Path.Path<infer Env, infer A>
    ? [A] extends [ReadonlyArray<unknown>]
      ? never
      : [A] extends [Readonly<Record<string, unknown>>]
        ? string extends keyof A
          ? never
          : Path.Path<Env, A>
        : never
    : never

const isForRange = (value: unknown): value is ForRange<number, number> =>
  isAuthentic('for-range', value)

const isForFields = (
  value: unknown,
): value is ForFields<unknown, Readonly<Record<string, unknown>>> =>
  isAuthentic('for-fields', value)

const isForTable = (value: unknown): value is ForTable<ReadonlyArray<unknown>> =>
  isAuthentic('for-table', value)

/**
 * Static inclusive integer range `[start, end]`, matching Effect's
 * `Array.range`. Both bounds must be literal safe integers with `start <= end`
 * and length within the node limit. A computed end makes a list whose length
 * is data: fold it with `Arr`'s folds.
 */
export const range = <const Start extends number, const End extends number>(
  start: Start & LiteralInt<Start>,
  end: End & LiteralInt<End>,
): ForRange<Start, End> => {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) {
    throw new Error(
      `[metakit] For.range: start (${String(start)}) and end (${String(end)}) must be literal safe integers. For dynamic lists use Arr.every or Arr.any`,
    )
  }
  if (start > end) {
    throw new Error(`[metakit] For.range: start (${start}) must be <= end (${end})`)
  }
  const length = end - start + 1
  if (length > DEFAULT_LIMITS.maxNodes) {
    throw new Error(
      `[metakit] For.range: range ${start}..${end} has ${length} elements, exceeding the ${DEFAULT_LIMITS.maxNodes}-node limit`,
    )
  }
  return made('for-range', { [ForRangeTypeId]: true as const, start, end })
}

/**
 * A constant table with a name: `For.any(For.table('lines', LINES), …)`
 * iterates `LINES` as a bare table does, and `Expr.show` prints the iteration
 * as one over `lines`. The name is documentation only, outside every hash.
 */
export const table = <const T extends ReadonlyArray<unknown>>(
  name: string,
  values: T,
): ForTable<T> => {
  if (name.trim().length === 0) throw new Error('[metakit] For.table: the name must not be empty')
  // cast: the same elements in the same places, their lists and records copied to every depth, which the caller cannot change
  const held = literalValue(values) as T
  return made('for-table', { [ForTableTypeId]: true as const, name, values: held })
}

/**
 * Iterate the declared fields of a `Schema.Struct` path accessor as
 * `{ name, each }`. Throws if `recordPath` is not a path whose Schema is a
 * single `Schema.Struct`.
 */
export const fields = <P extends Path.Path<never, Readonly<Record<string, unknown>>>>(
  recordPath: P & StructPath<P>,
): P extends Path.Path<infer Env, infer A extends Readonly<Record<string, unknown>>>
  ? ForFields<Env, A>
  : never => {
  const path: Path.Path<never, Readonly<Record<string, unknown>>> = recordPath
  const ast = Path.isPath(path) ? Path.astOf(path) : Option.none()
  if (Option.isNone(ast)) {
    throw new Error('[metakit] For.fields: expected a Schema.Struct path')
  }
  const rawAst = ast.value
  const label = Path.format(Path.segmentsOf(path))
  if (!SchemaAST.isObjects(rawAst) || rawAst.indexSignatures.length > 0) {
    throw new Error(`[metakit] For.fields: "${label}" is not a Schema.Struct`)
  }
  if (mayReadNone(path, rawAst)) {
    throw new Error(
      `[metakit] For.fields: a place above "${label}" may hold no value. Narrow to a present Schema.Struct first`,
    )
  }
  const structAst = rawAst
  const entries: Array<{
    readonly name: string
    readonly each: Path.PathAccessor<never, unknown>
  }> = []
  for (const prop of structAst.propertySignatures) {
    if (typeof prop.name !== 'string') continue
    const childAst = Option.some(prop.type)
    const childPath = Path.compose(
      path,
      Path.field<Readonly<Record<string, unknown>>, string>(prop.name, childAst),
    )
    entries.push(
      Object.freeze({
        name: prop.name,
        each: Path.reroot<never, unknown>(childPath, childAst),
      }),
    )
  }
  const result: ForFields<never, Readonly<Record<string, unknown>>> = made('for-fields', {
    // cast: phantom brand carrying Env and A only at the type level
    [ForFieldsTypeId]: undefined as never,
    path,
    entries: Object.freeze(entries),
    label: `fields(${label})`,
  })
  // cast: P is already constrained to Path<Env, A>, matching the conditional return type
  return result as never
}

interface ResolvedSource {
  /** The source's text in a message. */
  readonly label: string
  readonly source: ForOriginSource
  readonly items: ReadonlyArray<Item>
  readonly nullableSource: Option.Option<Node.Node>
}

/** One position: its key, the `each` the body is given, and the body's whole argument. */
interface Item {
  readonly key: string | number
  readonly each: unknown
  readonly arg: unknown
}

const indexed = (each: unknown, index: number): Item => ({ key: index, each, arg: { each, index } })

const resolveTable = (
  values: ReadonlyArray<unknown>,
  name: Option.Option<string>,
  combination: ForCombination,
): ResolvedSource => {
  const label = Option.getOrElse(name, () => `table(${values.length})`)
  const source = ForOriginSource.Table({ name, of: Node.Lit({ value: values }) })
  if (values.length > DEFAULT_LIMITS.maxNodes) {
    throw new Error(
      `[metakit] For.${combination}: ${label} has ${values.length} elements, exceeding the ${DEFAULT_LIMITS.maxNodes}-node limit`,
    )
  }
  return { label, source, items: values.map(indexed), nullableSource: Option.none() }
}

export const resolveSource = (source: unknown, combination: ForCombination): ResolvedSource => {
  if (isForRange(source)) {
    const items: Array<Item> = []
    for (let value = source.start, index = 0; value <= source.end; value++, index++) {
      items.push(indexed(value, index))
    }
    return {
      label: `range(${source.start}..${source.end})`,
      source: ForOriginSource.Range({ start: source.start, end: source.end }),
      items,
      nullableSource: Option.none(),
    }
  }
  if (isForFields(source)) {
    return {
      label: source.label,
      source: ForOriginSource.Fields({ of: nodeOf(source.path) }),
      items: source.entries.map(({ name, each }) => ({ key: name, each, arg: { name, each } })),
      nullableSource: Option.none(),
    }
  }
  if (isForTable(source)) return resolveTable(source.values, Option.some(source.name), combination)
  if (isExpr(source)) {
    const node = nodeOf(source)
    if (!Node.$is('Path')(node) || Option.isNone(node.ast)) {
      throw new Error(
        `[metakit] For.${combination}: expected a fixed Schema.Tuple. For dynamic lists use Arr.every or Arr.any`,
      )
    }
    const members = membersDroppingChecks(node.ast.value)
    const arrays = members.filter(SchemaAST.isArrays)
    if (arrays.length !== 1 || members.length !== 1) {
      throw new Error(
        `[metakit] For.${combination}: "${Path.format(node.segments)}" is not a fixed Schema.Tuple. Use Arr.every or Arr.any`,
      )
    }
    const tupleAst = arrays[0]!
    if (tupleAst.rest.length > 0) {
      throw new Error(
        `[metakit] For.${combination}: "${Path.format(node.segments)}" has a rest element. Use Arr.every or Arr.any`,
      )
    }
    const items: Array<Item> = []
    for (let index = 0; index < tupleAst.elements.length; index++) {
      // cast: source is verified to be a tuple Path of length tupleAst.elements.length
      const each = ArrIndex.at(source as Expr<never, ReadonlyArray<unknown>>, index as never)
      items.push(indexed(each, index))
    }
    return {
      label: Path.format(node.segments),
      source: ForOriginSource.Tuple({ of: node }),
      items,
      nullableSource: mayReadNone(Path.isPath(source) ? source : node, node.ast.value)
        ? Option.some(node)
        : Option.none(),
    }
  }
  if (Array.isArray(source)) return resolveTable(source, Option.none(), combination)
  throw new Error(
    `[metakit] For.${combination}: expected a constant array, a fixed Schema.Tuple path, or an unmodified For.table, For.range or For.fields made by this copy of MetaKit`,
  )
}
