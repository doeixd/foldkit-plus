/**
 * Typed, serializable paths into an environment (`Path<Env, A>`).
 *
 * Every `Path<Env, A>` is also an `Expr<Env, A>` (they share the same carrier
 * brand and `node` field), so paths drop straight into expressions while
 * `Transition.set` requires a path from the transition's state accessor.
 */
import { Equal, Hash, Inspectable, Option, Pipeable } from 'effect'
import type { HashSet, Schema, SchemaAST } from 'effect'
import type { Keyed, KeyedArray } from './keyedList.js'
import * as Node from './node.js'
import { rootOf, withRoot } from './pathRoot.js'
import { readOf, schemaOf, type PathRead, type PathSchema } from './pathSchema.js'
import { readAt, sameHeldValue, storeAt } from './pathStore.js'

export { optionInner } from './absenceShape.js'
export {
  declaredFields,
  isKeyedCheckId,
  KEYED_ANNOTATION_KEY,
  keyedListOf,
  readerAst,
  setListOf,
  type SetListInfo,
} from './pathSchema.js'
export { EVERY, isPrefix, meets, sameSegment } from './pathSegments.js'
export { HeldListId, isHeldList, readable, type HeldList } from './pathStore.js'

export const ExprTypeId: unique symbol = Symbol.for('metakit/Expr') // global: a term built by one copy of the package is recognised by another only through this shared key
export const PathTypeId: unique symbol = Symbol.for('metakit/Path') // global: same reason as ExprTypeId
declare const StatePathTypeId: unique symbol

/**
 * Pure, terminating expression reading paths from `Env` and producing `A`.
 * `Env` is contravariant (phantom) so an expression over `{ row }` widens into
 * `{ row, principal }` without adapters.
 */
export interface Expr<in Env, out A>
  extends Pipeable.Pipeable, Equal.Equal, Inspectable.Inspectable {
  readonly [ExprTypeId]: {
    readonly env: (env: Env) => void
    readonly out: () => A
  }
  readonly node: Node.Node
}

/**
 * A typed lens into `Env` producing `A`. Subtype of `Expr<Env, A>`.
 */
export interface Path<Env, A> extends Expr<Env, A> {
  readonly [PathTypeId]: {
    readonly env: (env: Env) => void
    readonly out: () => A
  }
  readonly node: Node.PathNode
  readonly segments: ReadonlyArray<string>
  readonly ast: Option.Option<SchemaAST.AST>
}

export type AnyPath = Path<never, unknown>

declare const FieldTypeId: unique symbol

/**
 * A path to field `K` of an element `E`, whose type holds the field's name: what
 * a field selector such as `each => each.sku` returns. The name lives only in
 * the type; at run time the path's one segment is the name.
 */
export interface Field<E, K extends keyof E & string> extends Path<unknown, Read<E[K]>> {
  readonly [FieldTypeId]: K
}

/** One `Field` per key of `E`, one level deep: what a field selector is handed. */
export type Fields<E> = {
  readonly [K in Exclude<keyof E & string, keyof Path<unknown, unknown>>]: Field<E, K>
}

/** Picks field `K` of an element `E`: `each => each.sku`. */
export type Selector<E, K extends keyof E & string> = (each: Fields<E>) => Field<E, K>

/** A path rooted in the state slice of a transition. */
export type StatePath<Env, A> = Path<Env, A> & { readonly [StatePathTypeId]: true }

const pathProto = /*#__PURE__*/ (() => ({
  pipe(this: unknown) {
    return Pipeable.pipeArguments(this, arguments)
  },
  [Equal.symbol](this: { readonly node: Node.Node }, that: unknown): boolean {
    return (
      typeof that === 'object' &&
      that !== null &&
      ExprTypeId in that &&
      Node.key(this.node) === Node.key((that as Expr<never, unknown>).node)
    )
  },
  [Hash.symbol](this: { readonly node: Node.Node }): number {
    return Hash.string(Node.key(this.node))
  },
  toJSON(this: { readonly segments: ReadonlyArray<string> }) {
    return { _id: 'metakit/Path', path: format(this.segments) }
  },
  toString(this: { readonly segments: ReadonlyArray<string> }) {
    return `Path(${format(this.segments)})`
  },
  [Inspectable.NodeInspectSymbol](this: { readonly segments: ReadonlyArray<string> }) {
    return `Path(${format(this.segments)})`
  },
}))()

/** Whether the path's value is an `Option`, read from its Schema when it was built (`readOf`). */
const HoldsOption: unique symbol = Symbol.for('metakit/Path.holdsOption') // global: a path built by another copy of the package writes an Option as this one does only through this shared key

const holdsOption = (path: object): boolean =>
  (path as { readonly [HoldsOption]?: boolean })[HoldsOption] === true

/** Whether an `Option` lies above the path's end, read from its Schema when it was built and carried by `compose`. */
const UnderOption: unique symbol = Symbol.for('metakit/Path.underOption') // global: same reason as HoldsOption

/** Whether the path descends through an `Option`: a write under it has no place to go (`Path.set`), and `Transition.lift` refuses it. */
export const underOption = (path: object): boolean =>
  (path as { readonly [UnderOption]?: boolean })[UnderOption] === true

const SetFrom: unique symbol = Symbol.for('metakit/Path.setFrom') // global: same reason as HoldsOption
type SetRebuilder = (items: ReadonlyArray<unknown>) => unknown
const setFromOf = (path: object): SetRebuilder | undefined =>
  (path as { readonly [SetFrom]?: SetRebuilder })[SetFrom]

/** A `Path` over `read`, what was read of its Schema; none for a path of raw segments. */
const carrier = <Env, A>(
  segments: ReadonlyArray<string>,
  read: Option.Option<PathRead>,
  bound: Node.Binder | undefined,
  under = false,
): Path<Env, A> => {
  const frozen = Object.freeze([...segments])
  const ast = Option.map(read, ({ ast }) => ast)
  const setFrom = Option.match(read, { onNone: () => undefined, onSome: r => r.setFrom })
  const node = Node.Path({ segments: frozen, ast, ...(bound === undefined ? {} : { bound }) })
  return Object.assign(Object.create(pathProto) as Path<Env, A>, {
    // cast: the type ids are phantom brands that exist only in the type, so no value is read from them
    [ExprTypeId]: undefined as never,
    [PathTypeId]: undefined as never,
    [HoldsOption]: Option.exists(read, ({ option }) => option),
    [UnderOption]: under,
    ...(setFrom === undefined ? {} : { [SetFrom]: setFrom }),
    node,
    segments: frozen,
    ast,
  })
}

/** Construct a `Path` from raw segments and an optional Schema AST; with `bound`, a read of that binder's element. */
export const make = <Env, A>(
  segments: ReadonlyArray<string>,
  ast: Option.Option<SchemaAST.AST> = Option.none(),
  bound?: Node.Binder,
): Path<Env, A> => carrier(segments, Option.map(ast, readOf), bound)

/** The identity path `Env -> Env`. */
export const root = <Env>(ast: Option.Option<SchemaAST.AST> = Option.none()): Path<Env, Env> =>
  make<Env, Env>([], ast)

/** Field path `Env -> Env[K]` for a direct property of `Env`. */
export const field = <Env extends object, K extends keyof Env & string>(
  key: K,
  ast: Option.Option<SchemaAST.AST> = Option.none(),
): Path<Env, Env[K]> => make<Env, Env[K]>([key], ast)

/** Compose `Outer -> Mid` with `Mid -> Inner`. */
export function compose<Outer, Mid, Inner>(
  outer: StatePath<Outer, Mid>,
  inner: Path<Mid, Inner>,
): StatePath<Outer, Inner>
export function compose<Outer, Mid, Inner>(
  outer: Path<Outer, Mid>,
  inner: Path<Mid, Inner>,
): Path<Outer, Inner>
export function compose<Outer, Mid, Inner>(
  outer: Path<Outer, Mid>,
  inner: Path<Mid, Inner>,
): Path<Outer, Inner> {
  const read = Option.map(inner.ast, ast => ({ ast, option: holdsOption(inner) }))
  const setFrom = setFromOf(inner)
  return withRoot(
    carrier<Outer, Inner>(
      [...outer.segments, ...inner.segments],
      setFrom === undefined ? read : Option.map(read, r => ({ ...r, setFrom })),
      outer.node.bound,
      underOption(outer) || holdsOption(outer) || underOption(inner),
    ),
    rootOf(outer),
  )
}

/**
 * Read the value at `path` from `env`, or `Option.none()` if any segment is
 * missing. A Schema path reads logical values (`Option`, sets); a raw path reads storage.
 */
export const get = <Env, A>(path: Path<Env, A>, env: Env): Option.Option<A> => {
  const bound = path.node.bound
  let current: unknown = env
  if (bound !== undefined) {
    const element = Node.held(env, bound)
    if (Option.isNone(element)) return Option.none()
    current = element.value
  }
  // cast: the value at a path of `A` is an `A`; the read walks storage, which has no type
  return readAt(path.segments, current, Option.isSome(path.ast)) as Option.Option<A>
}

/**
 * Pure structural update at `path` inside `env`, returning `env` untouched when unchanged.
 */
export const set = <Env, A>(path: Path<Env, A>, env: Env, value: A): Env => {
  if (path.node.bound !== undefined) {
    throw new Error(
      `[metakit] Path: "${format(path.segments)}" reads a fold's element, which is not a place to write`,
    )
  }
  const setFrom = setFromOf(path)
  if (path.segments.length === 0) {
    const built = setFrom !== undefined && Array.isArray(value) ? setFrom(value) : value
    // cast: an empty path is the whole environment, so A and Env are the same type, which Path<Env, A> cannot say
    return sameHeldValue(env, built) ? env : (built as unknown as Env)
  }
  const logical = Option.isSome(path.ast)
  const option = holdsOption(path)
  const stored = option ? (value === null ? Option.none() : Option.some(value)) : value
  const kept =
    setFrom !== undefined && Array.isArray(value)
      ? option
        ? Option.some(setFrom(value))
        : setFrom(value)
      : stored
  if (logical && !option) {
    let current: unknown = env
    for (let index = 0; index < path.segments.length - 1; index++) {
      if (current === null || typeof current !== 'object') break
      const segment = path.segments[index]!
      current = Object.hasOwn(current, segment)
        ? (current as Record<string, unknown>)[segment]
        : undefined
      if (Option.isOption(current)) {
        throw new Error(
          `[metakit] Path: "${format(path.segments)}" is inside the Option at "${format(path.segments.slice(0, index + 1))}": write the whole value`,
        )
      }
    }
  }
  const existing = get(path, env)
  if (Option.isSome(existing) && Object.is(existing.value, value)) {
    return env
  }
  if (
    setFrom !== undefined &&
    Option.exists(readAt(path.segments, env, false), held => sameHeldValue(held, kept))
  ) {
    return env
  }
  // cast: a write at a place copies `env`'s own shape with one value replaced
  return storeAt(path.segments, env, kept) as Env
}

/**
 * Dot-joined form of a path (e.g. `"row.balance"`, or `"$"` for root), one
 * text per path: a `.` or `\` inside a segment is written `\.` or `\\`, and a
 * segment that is `$` alone is written `\$`, so the field `"a.b"` is `a\.b`
 * and never the nested `a.b`. Readers that name a field by it (the solver's
 * variables, a witness's keys) rely on that.
 */
export const format = (segments: ReadonlyArray<string>): string =>
  segments.length === 0
    ? '$'
    : segments
        .map(segment => (segment === '$' ? '\\$' : segment.replace(/[\\.]/g, '\\$&')))
        .join('.')

/** What a path reads: an `Option` reads as its value or null, and an absent/undefined field reads as null. */
export type Read<A> = [Exclude<A, undefined>] extends [Option.Option<infer T>]
  ? Listed<T> | null
  : undefined extends A
    ? Listed<Exclude<A, undefined>> | null
    : Listed<A>

/** A keyed list or declared set as a reader reads it: the list of its elements. */
type Listed<A> =
  A extends Keyed<infer Row, infer K>
    ? KeyedArray<Row, K>
    : A extends ReadonlySet<infer E>
      ? ReadonlyArray<E>
      : A extends HashSet.HashSet<infer E>
        ? ReadonlyArray<E>
        : A

/** `null` where a read of `A` may give null: a null, an absent key, or a none. */
type NullIn<A> = null extends A ? null : undefined extends A ? null : never

/**
 * Recursive typed accessor for `A`: plain object properties become nested
 * accessors, and every level is a `Path`. `Option` reads as its value or null.
 * Fields colliding with `Path` (`node`, `segments`, `ast`) use `Path.compose`.
 */
export type PathAccessor<Env, A, Writable extends boolean = false> = (Writable extends true
  ? StatePath<Env, Read<A>>
  : Path<Env, Read<A>>) &
  AccessorFields<Env, Read<A>, Writable>

type AccessorFields<Env, A, Writable extends boolean> = [NonNullable<A>] extends [
  ((...args: never) => unknown) | ReadonlyArray<unknown> | Date,
]
  ? [NonNullable<A>] extends [ReadonlyArray<unknown>]
    ? {
        // A tuple's fixed positions, `line[0]`; a list has none, so `list[i]` does not compile (#727).
        readonly [K in keyof NonNullable<A> & `${number}`]: PathAccessor<
          Env,
          NonNullable<A>[K] | NullIn<A>,
          Writable
        >
      }
    : unknown
  : [NonNullable<A>] extends [object]
    ? {
        readonly [
          K in Exclude<keyof NonNullable<A> & string, keyof Path<unknown, unknown>>
        ]: PathAccessor<Env, NonNullable<A>[K] | NullIn<A>, Writable>
      }
    : unknown

/** The element a body's accessor reads: its binder, whether the body is still being built, and who builds it. */
export interface Element {
  readonly binder: Node.Binder
  readonly open: () => boolean
  readonly name: string
}

const ElementKey: unique symbol = Symbol('metakit/Path.element')

/**
 * An accessor over `ast` at `path`'s place, which reads the same element
 * where `path` reads one, and refuses to be used when `path` would.
 */
export const reroot = <Env, A>(
  path: Path<Env, unknown>,
  ast: Option.Option<SchemaAST.AST>,
): PathAccessor<Env, A> => {
  const bound = path.node.bound
  const held = (path as { readonly [ElementKey]?: Element })[ElementKey]
  return accessor<Env, A>(
    path.segments,
    ast,
    bound === undefined ? undefined : (held ?? { binder: bound, open: () => true, name: 'Path' }),
  )
}

/**
 * Build a `PathAccessor<Env, A>` rooted at `segments` from an Effect `Schema`
 * AST so `({ row, principal }) => Num.lte(row.reserved, row.balance)` yields
 * typed `Path` values with their field ASTs attached. With `element`, every
 * path reads that binder's element, and refuses to be used once its body
 * has returned.
 */
export const accessor = <Env, A>(
  segments: ReadonlyArray<string>,
  ast: Option.Option<SchemaAST.AST>,
  element?: Element,
): PathAccessor<Env, A> =>
  rootedAccessor(segments, Option.map(ast, schemaOf), element, Option.none())

/** The text an expression or a path gives where JavaScript turns it into a key (`toString`). */
const COERCED_EXPR = /^(?:Expr|Path)\(.*\)$/s

/**
 * `accessor` over what was read of its Schema, whose paths are read from the
 * root of `root` (`Path.from`). It reads no Schema itself: each child's
 * `PathSchema` comes from its parent's, so `Path.of` keeps no Schema reader.
 */
const rootedAccessor = <Env, A>(
  segments: ReadonlyArray<string>,
  schema: Option.Option<PathSchema>,
  element: Element | undefined,
  root: Option.Option<Schema.Top>,
): PathAccessor<Env, A> => {
  if (Option.isSome(schema)) {
    // An `Option` of a nullable value or another `Option`: two absences collapse into one null in expressions.
    if (schema.value.nullableOption) {
      throw new Error(
        `[metakit] Path: "${format(segments)}" is an Option of a value that may be null, which a path cannot tell from none`,
      )
    }
    if (schema.value.nestedOption) {
      throw new Error(
        `[metakit] Path: "${format(segments)}" is a nested Option (Option of an Option), whose two absences collapse into one null in expressions`,
      )
    }
  }
  const base = carrier<Env, A>(
    segments,
    schema,
    element?.binder,
    Option.exists(schema, ({ underOption }) => underOption),
  )
  const fieldOf = (name: string): Option.Option<PathSchema> =>
    Option.flatMap(schema, ({ field }) => field(name))
  const declares = (name: string): boolean => Option.isSome(fieldOf(name))
  const children = new Map<string, PathAccessor<Env, unknown>>() // state: this accessor's own child accessors, kept so a path read twice is one object; it dies with the accessor
  const baseSetFrom = setFromOf(base)
  const target: Record<PropertyKey, unknown> = withRoot(
    Object.assign(Object.create(pathProto), {
      [ExprTypeId]: base[ExprTypeId],
      [PathTypeId]: base[PathTypeId],
      [HoldsOption]: holdsOption(base),
      [UnderOption]: underOption(base),
      ...(baseSetFrom === undefined ? {} : { [SetFrom]: baseSetFrom }),
      [ElementKey]: element,
      segments: base.segments,
      ast: base.ast,
    }),
    root,
  )
  Object.defineProperty(target, 'node', {
    enumerable: true,
    get: () => {
      if (element !== undefined && !element.open()) {
        const read = ['element', ...segments].join('.')
        throw new Error(
          `[metakit] ${element.name}: "${read}" reads the element of a body that has returned; build what reads it inside that body`,
        )
      }
      return base.node
    },
  })
  return new Proxy(target, {
    get(obj, prop, receiver) {
      if (
        typeof prop === 'symbol' ||
        Object.hasOwn(obj, prop) ||
        prop === Equal.symbol ||
        prop === Hash.symbol ||
        ((prop === 'pipe' || prop === 'toString' || prop === 'toJSON') && !declares(prop))
      ) {
        return Reflect.get(obj, prop, receiver)
      }
      let child = children.get(prop)
      if (child === undefined) {
        // `$.board[input.cell]`: JavaScript names the key by the expression's text, which no
        // element has, so the read would be null wherever it runs (#727).
        if (COERCED_EXPR.test(prop) && !declares(prop)) {
          throw new Error(
            `[metakit] Path: "${format(segments)}" is indexed by the expression ${prop}, which a path cannot hold; read the element with Arr.at(list, index)`,
          )
        }
        child = rootedAccessor<Env, unknown>([...segments, prop], fieldOf(prop), element, root)
        children.set(prop, child)
      }
      return child
    },
  }) as PathAccessor<Env, A>
}

/** Build a `PathAccessor` for any TypeScript type `Env` (e.g. `Path.of<AppModel>().account`). */
export const of = <Env>(): PathAccessor<Env, Env> =>
  rootedAccessor<Env, Env>([], Option.none(), undefined, Option.none())

/** Build a `PathAccessor` for a single Schema's `Type`. */
export const forSchema = <S extends Schema.Top>(schema: S): PathAccessor<S['Type'], S['Type']> =>
  rootedAccessor<S['Type'], S['Type']>(
    [],
    Option.some(schemaOf(schema.ast)),
    undefined,
    Option.some(schema),
  )

/** Alias for `forSchema` matching `Path.from(Account).balance`. */
export { forSchema as from }

/** Map `{ k: Schema }` to `{ readonly [K]: Schema['Type'] }`. */
export type EnvOf<Shape extends Readonly<Record<string, Schema.Top>>> = {
  readonly [K in keyof Shape]: Shape[K]['Type']
}

/**
 * Constraint for a generic helper that both composes a Schema (`Schema.Struct`,
 * `Schema.Array`, `Expr.refine`) and decodes it synchronously
 * (`Schema.decodeUnknownSync`).
 */
export type SchemaOf = Schema.Top & Schema.ConstraintDecoder<unknown>

/** Build the proxy record `{ row, principal, ... }` for an `Env` shape. */
export const forEnv = <Shape extends Readonly<Record<string, Schema.Top>>>(
  shape: Shape,
): { readonly [K in keyof Shape & string]: PathAccessor<EnvOf<Shape>, Shape[K]['Type']> } => {
  const result: Record<string, unknown> = {}
  for (const [key, schema] of Object.entries(shape)) {
    result[key] = accessor([key], Option.some(schema.ast))
  }
  return result as {
    readonly [K in keyof Shape & string]: PathAccessor<EnvOf<Shape>, Shape[K]['Type']>
  }
}

export const isPath = (value: unknown): value is AnyPath =>
  typeof value === 'object' && value !== null && PathTypeId in value
