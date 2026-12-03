/**
 * Typed, serializable paths into an environment (`Path<Env, A>`).
 *
 * Every `Path<Env, A>` is also an `Expr<Env, A>` (they share the same carrier
 * brand and `node` field), so paths drop straight into expressions while
 * `Transition.set` requires a path from the transition's state accessor.
 */
import { Equal, Hash, Inspectable, Option, Pipeable, SchemaAST } from 'effect'
import type { Schema } from 'effect'
import { absenceOf, optionInner } from './absence.js'
import * as Node from './node.js'
import { rootOf, withRoot } from './pathRoot.js'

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

/** Construct a `Path` from raw segments and an optional Schema AST; with `bound`, a read of that binder's element. */
export const make = <Env, A>(
  segments: ReadonlyArray<string>,
  ast: Option.Option<SchemaAST.AST> = Option.none(),
  bound?: Node.Binder,
): Path<Env, A> => {
  const frozen = Object.freeze([...segments])
  const node = Node.Path({ segments: frozen, ast, ...(bound === undefined ? {} : { bound }) })
  return Object.assign(Object.create(pathProto) as Path<Env, A>, {
    // cast: the type ids are phantom brands that exist only in the type, so no value is read from them
    [ExprTypeId]: undefined as never,
    [PathTypeId]: undefined as never,
    node,
    segments: frozen,
    ast,
  })
}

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
  return withRoot(
    make<Outer, Inner>([...outer.segments, ...inner.segments], inner.ast, outer.node.bound),
    rootOf(outer),
  )
}

/** True for a path whose Schema declares it an `Option` (`Schema.Option`, `Schema.OptionFromNullOr`, including optional/nullable wrappers). */
const optionPath = <Env, A>(path: Path<Env, A>): boolean =>
  Option.exists(path.ast, ast => absenceOf(ast).isOption)

/**
 * Read the value at `path` from `env`, or `Option.none()` if any segment is
 * missing. A path built from a Schema reads the logical value: through an
 * `Option` to its value, or null for a none; a path made from raw segments
 * reads storage, an `Option` included.
 */
export const get = <Env, A>(path: Path<Env, A>, env: Env): Option.Option<A> => {
  const logical = Option.isSome(path.ast)
  const bound = path.node.bound
  let current: unknown = env
  if (bound !== undefined) {
    const element = Node.held(env, bound)
    if (Option.isNone(element)) return Option.none()
    current = element.value
  }
  for (const segment of path.segments) {
    if (logical && Option.isOption(current)) {
      if (Option.isNone(current)) return Option.some(null as A)
      current = current.value
    }
    if (current === null || typeof current !== 'object' || !Object.hasOwn(current, segment)) {
      return Option.none()
    }
    current = (current as Record<string, unknown>)[segment]
  }
  return Option.some((logical && Option.isOption(current) ? readable(current) : current) as A)
}

const ARRAY_INDEX = /^(0|[1-9]\d*)$/

/**
 * Pure structural update at `path` inside `env`. Returns a new object along
 * the updated spine; returns `env` untouched when the new value is `Object.is`
 * equal to the existing one.
 */
export const set = <Env, A>(path: Path<Env, A>, env: Env, value: A): Env => {
  if (path.node.bound !== undefined) {
    throw new Error(
      `[metakit] Path: "${format(path.segments)}" reads a fold's element, which is not a place to write`,
    )
  }
  if (path.segments.length === 0) {
    // cast: an empty path is the whole environment, so A and Env are the same type, which Path<Env, A> cannot say
    return Object.is(env, value) ? env : (value as unknown as Env)
  }
  const logical = Option.isSome(path.ast)
  const stored =
    logical && optionPath(path) ? (value === null ? Option.none() : Option.some(value)) : value
  if (logical && !optionPath(path)) {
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
  const updateAt = (current: unknown, index: number): unknown => {
    const key = path.segments[index]!
    const base =
      current !== null && typeof current === 'object' ? (current as Record<string, unknown>) : {}
    const existingChild = Object.hasOwn(base, key) ? base[key] : undefined
    const nextChild =
      index === path.segments.length - 1 ? stored : updateAt(existingChild, index + 1)
    // An array stays one: a spread would turn it into an object keyed by index.
    if (Array.isArray(current) && ARRAY_INDEX.test(key) && Number(key) <= current.length) {
      const next: Array<unknown> = [...current]
      next[Number(key)] = nextChild
      return next
    }
    return { ...base, [key]: nextChild }
  }
  return updateAt(env, 0) as Env
}

/** The segment of a footprint that stands for every element of a list: `todos.*.title`. */
export const EVERY = '*'

/** Whether two segments can name one place: equal, or either stands for every element. */
export const sameSegment = (a: string, b: string): boolean => a === b || a === EVERY || b === EVERY

/**
 * True when `prefix` is a segment prefix of `target` (useful for cache and
 * surface invalidation). A `*` segment on either side matches any one
 * segment, so `todos.*` is a prefix of `todos.3.title` and of `todos.*.title`.
 */
export const isPrefix = (prefix: ReadonlyArray<string>, target: ReadonlyArray<string>): boolean => {
  if (prefix.length > target.length) return false
  for (let i = 0; i < prefix.length; i++) {
    if (!sameSegment(prefix[i]!, target[i]!)) return false
  }
  return true
}

/** Whether two paths meet: one is a prefix of the other, `*` matching any one segment. */
export const meets = (a: ReadonlyArray<string>, b: ReadonlyArray<string>): boolean =>
  isPrefix(a, b) || isPrefix(b, a)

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
  ? T | null
  : undefined extends A
    ? Exclude<A, undefined> | null
    : A

/** `null` where a read of `A` may give null: a null, an absent key, or a none. */
type NullIn<A> = null extends A ? null : undefined extends A ? null : never

/**
 * Recursive typed accessor for an environment value `A`: every plain object
 * property (including TypeScript `interface`s) becomes a nested
 * `PathAccessor<Env, A[K]>`, and every level is itself a `Path<Env, A>`.
 * An `Option` reads as its value or null, and a field under a value that may
 * be null may be null too, as evaluation reads it.
 *
 * A field named as a member of `Path` itself (`node`, `segments`, `ast`) is
 * not reached by its name, which reads the member: compose it,
 * `Path.compose(parent, Path.field('segments'))`.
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

export { optionInner }

const admitsNull = (ast: SchemaAST.AST): boolean =>
  SchemaAST.isNull(ast) ||
  SchemaAST.isUndefined(ast) ||
  (SchemaAST.isUnion(ast) && ast.types.some(admitsNull))

/** The struct a path into `ast` reads fields of: through an `Option` and a null or absent alternative. */
const structOf = (ast: SchemaAST.AST): Option.Option<SchemaAST.Objects> => {
  const inner = optionInner(ast)
  if (Option.isSome(inner)) return structOf(inner.value)
  if (SchemaAST.isObjects(ast)) return Option.some(ast)
  if (!SchemaAST.isUnion(ast)) return Option.none()
  const present = ast.types.filter(member => !admitsNull(member))
  return present.length === 1 ? structOf(present[0]!) : Option.none()
}

/** The structs of a union a path reads fields of, through an `Option` and a null or absent alternative; empty where any member is not one. */
const unionStructs = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.Objects> => {
  const inner = optionInner(ast)
  if (Option.isSome(inner)) return unionStructs(inner.value)
  if (!SchemaAST.isUnion(ast)) return []
  const present = ast.types.filter(member => !admitsNull(member))
  return present.every(SchemaAST.isObjects) ? present : []
}

/**
 * The Schema of each field of a union of structs that every member declares:
 * the one they share, or, where each declares a literal (a tag), the union of
 * those literals. A field only some members declare has none, as a read of
 * it may be any member's.
 */
const sharedAsts = (members: ReadonlyArray<SchemaAST.Objects>): Map<string, SchemaAST.AST> => {
  const map = new Map<string, SchemaAST.AST>()
  const [first, ...rest] = members
  if (first === undefined) return map
  for (const prop of first.propertySignatures) {
    const name = prop.name
    if (typeof name !== 'string') continue
    const types = [prop.type]
    for (const member of rest) {
      const other = member.propertySignatures.find(each => each.name === name)
      if (other !== undefined) types.push(other.type)
    }
    if (types.length !== members.length) continue
    if (types.every(type => type === prop.type)) map.set(name, prop.type)
    else if (types.every(type => SchemaAST.isLiteral(type) && !SchemaAST.isOptional(type))) {
      map.set(name, new SchemaAST.Union(types))
    }
  }
  return map
}

/** The members of `ast` a path reads a value of: through an `Option`, without null and undefined. */
const presentMembers = (ast: SchemaAST.AST): ReadonlyArray<SchemaAST.AST> => {
  const inner = optionInner(ast)
  if (Option.isSome(inner)) return presentMembers(inner.value)
  if (SchemaAST.isUnion(ast)) return ast.types.flatMap(presentMembers)
  return admitsNull(ast) ? [] : [ast]
}

const propertyAsts = (ast: Option.Option<SchemaAST.AST>): ReadonlyMap<string, SchemaAST.AST> => {
  const map = new Map<string, SchemaAST.AST>()
  if (Option.isNone(ast)) return map
  // A tuple's fixed positions, each by its index, as JavaScript names an array's element.
  const tuples = presentMembers(ast.value).filter(SchemaAST.isArrays)
  if (tuples.length === 1) {
    tuples[0]!.elements.forEach((element, index) => map.set(String(index), element))
    return map
  }
  const struct = structOf(ast.value)
  if (Option.isNone(struct)) return sharedAsts(unionStructs(ast.value))
  for (const prop of struct.value.propertySignatures) {
    if (typeof prop.name === 'string') map.set(prop.name, prop.type)
  }
  return map
}

/** The names of the fields the Schema `ast` declares, where it is one struct (or an `Option` or nullable of one); none where it is not known to be. */
export const declaredFields = (
  ast: Option.Option<SchemaAST.AST>,
): Option.Option<ReadonlySet<string>> =>
  Option.map(
    Option.flatMap(ast, structOf),
    struct =>
      new Set(
        struct.propertySignatures.flatMap(prop =>
          typeof prop.name === 'string' ? [prop.name] : [],
        ),
      ),
  )

/** What evaluation reads of a held value: an `Option`'s value, or null for none. */
export const readable = (value: unknown): unknown =>
  Option.isOption(value) ? Option.getOrNull(value) : value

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
): PathAccessor<Env, A> => rootedAccessor(segments, ast, element, Option.none())

/** The text an expression or a path gives where JavaScript turns it into a key (`toString`). */
const COERCED_EXPR = /^(?:Expr|Path)\(.*\)$/s

/** `accessor`, whose paths are read from the root of `root` (`Path.from`). */
const rootedAccessor = <Env, A>(
  segments: ReadonlyArray<string>,
  ast: Option.Option<SchemaAST.AST>,
  element: Element | undefined,
  root: Option.Option<Schema.Top>,
): PathAccessor<Env, A> => {
  if (Option.isSome(ast)) {
    const absence = absenceOf(ast.value)
    // An `Option` of a nullable value or another `Option`: two absences collapse into one null in expressions.
    if (absence.isNullableOption) {
      throw new Error(
        `[metakit] Path: "${format(segments)}" is an Option of a value that may be null, which a path cannot tell from none`,
      )
    }
    if (absence.isNestedOption) {
      throw new Error(
        `[metakit] Path: "${format(segments)}" is a nested Option (Option of an Option), whose two absences collapse into one null in expressions`,
      )
    }
  }
  const base = make<Env, A>(segments, ast, element?.binder)
  const props = propertyAsts(ast)
  const children = new Map<string, PathAccessor<Env, unknown>>() // state: this accessor's own child accessors, kept so a path read twice is one object; it dies with the accessor
  const target: Record<PropertyKey, unknown> = withRoot(
    Object.assign(Object.create(pathProto), {
      [ExprTypeId]: base[ExprTypeId],
      [PathTypeId]: base[PathTypeId],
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
        ((prop === 'pipe' || prop === 'toString' || prop === 'toJSON') && !props.has(prop))
      ) {
        return Reflect.get(obj, prop, receiver)
      }
      let child = children.get(prop)
      if (child === undefined) {
        // `$.board[input.cell]`: JavaScript names the key by the expression's text, which no
        // element has, so the read would be null wherever it runs (#727).
        if (COERCED_EXPR.test(prop) && !props.has(prop)) {
          throw new Error(
            `[metakit] Path: "${format(segments)}" is indexed by the expression ${prop}, which a path cannot hold; read the element with Arr.at(list, index)`,
          )
        }
        const childAst = Option.fromUndefinedOr(props.get(prop))
        child = rootedAccessor<Env, unknown>([...segments, prop], childAst, element, root)
        children.set(prop, child)
      }
      return child
    },
  }) as PathAccessor<Env, A>
}

/** Build a `PathAccessor` for any TypeScript type `Env` (e.g. `Path.of<AppModel>().account`). */
export const of = <Env>(): PathAccessor<Env, Env> => accessor<Env, Env>([], Option.none())

/** Build a `PathAccessor` for a single Schema's `Type`. */
export const forSchema = <S extends Schema.Top>(schema: S): PathAccessor<S['Type'], S['Type']> =>
  rootedAccessor<S['Type'], S['Type']>([], Option.some(schema.ast), undefined, Option.some(schema))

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
