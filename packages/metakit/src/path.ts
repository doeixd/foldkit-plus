/**
 * Typed, serializable paths into an environment (`Path<Env, A>`).
 *
 * Every `Path<Env, A>` is also an `Expr<Env, A>` (they share the same carrier
 * brand and `node` field), so paths drop straight into expressions while
 * `Transition.set` requires a path from the transition's state accessor.
 */
import { Equal, Hash, Inspectable, Option, Pipeable } from 'effect'
import type { Schema, SchemaAST } from 'effect'
import type { Keyed, KeyedArray } from './keyedList.js'
import * as Node from './node.js'
import { rootOf, withRoot } from './pathRoot.js'
import { holdOptionAst, leftOut } from './absenceShape.js'
import { findHoldPlanOf, readOf, schemaOf, type PathRead, type PathSchema } from './pathSchema.js'
import {
  format,
  isHeldList,
  readable,
  readAt as readStored,
  rowAtSegment,
  storeAt,
} from './pathStore.js'
import { readHeld } from './nodeText.js'

export { optionInner } from './absenceShape.js'
export {
  declaredFields,
  isKeyedCheckId,
  KEYED_ANNOTATION_KEY,
  keyedListOf,
  readerAst,
  SET_ANNOTATION_KEY,
  setListOf,
  type SetListInfo,
} from './pathSchema.js'
export { EVERY, isPosition, isPrefix, meets, sameSegment } from './pathSegments.js'
export { formatPlace, Segment } from './storedPath.js'
// The held-value protocol a collection's own module reads through (a keyed list, a declared set):
// how a value is held, and reading and storing a value at a path's segments.
export {
  format,
  HeldListId,
  isHeldList,
  readable,
  readAt as readStored,
  storeAt,
  type HeldList,
} from './pathStore.js'
export { FieldHoldKey, readFieldHoldDescriptor } from './nodeKey.js'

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

/** Unstripped Schema AST before `readerAst`, carried so `Path.set` rebuilds all held forms. */
const RawAstKey: unique symbol = Symbol.for('metakit/Path.rawAst') // global: same reason as HoldsOption

const rawAstOf = (path: object): Option.Option<SchemaAST.AST> =>
  Option.fromUndefinedOr((path as { readonly [RawAstKey]?: SchemaAST.AST })[RawAstKey])

/** Every position of a read of `segments` taken as storage: no Schema is carried above its end. */
const stored = (segments: ReadonlyArray<string>): ReadonlyArray<Node.HeldRead> =>
  segments.map(() => 'storage')

/** How a read takes the value at the end of a path over `read`: storage where it has no Schema. */
const formAtEnd = (read: Option.Option<PathRead>): Node.HeldRead =>
  Option.isSome(read) ? read.value.form : 'storage'

/** How a read of `path` takes each of its positions (`Node.PathNode.forms`). */
const formsAlong = (path: Node.PathNode): ReadonlyArray<Node.HeldRead> =>
  path.forms ?? [...stored(path.segments), 'storage']

/**
 * A `Path` over `read`, what was read of its Schema; none for a path of raw
 * segments. `forms` is how each position is read, the environment first and
 * the end last, from the Schemas the accessors on the way were built from.
 */
const carrier = <Env, A>(
  segments: ReadonlyArray<string>,
  read: Option.Option<PathRead>,
  bound: Node.Binder | undefined,
  forms: ReadonlyArray<Node.HeldRead>,
  under = false,
  set = Option.isSome(read) ? read.value.set : undefined,
  root?: Node.PathRoot,
): Path<Env, A> => {
  const frozen = Object.freeze([...segments])
  const ast = Option.map(read, ({ ast }) => ast)
  const rawAst = Option.isSome(read) ? (read.value.rawAst ?? read.value.ast) : undefined
  const node = Node.Path({
    segments: frozen,
    ast,
    ...(bound === undefined ? {} : { bound }),
    ...(set === undefined ? {} : { set }),
    ...(bound === undefined && root !== undefined ? { root } : {}),
    // A read of no Schema anywhere is storage, which a path with no `forms` says.
    ...(forms.every(form => form === 'storage') ? {} : { forms: Object.freeze([...forms]) }),
  })
  return Object.assign(Object.create(pathProto) as Path<Env, A>, {
    // cast: the type ids are phantom brands that exist only in the type, so no value is read from them
    [ExprTypeId]: undefined as never,
    [PathTypeId]: undefined as never,
    [HoldsOption]: Option.exists(read, ({ option }) => option),
    [UnderOption]: under,
    ...(rawAst === undefined ? {} : { [RawAstKey]: rawAst }),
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
): Path<Env, A> => {
  const read = Option.map(ast, readOf)
  return carrier(segments, read, bound, [...stored(segments), formAtEnd(read)])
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
  const outerAst = outer.ast
  const anchor: Node.PathRoot | undefined =
    outer.node.bound !== undefined
      ? undefined
      : (outer.node.root ??
        (Option.isSome(outerAst)
          ? {
              at: outer.segments,
              ast: Option.getOrElse(rawAstOf(outer), () => outerAst.value),
            }
          : undefined))
  // `Mid` is read as the outer path's Schema says, else as the inner's.
  const outerForms = formsAlong(outer.node)
  const innerForms = formsAlong(inner.node)
  const mid = outerForms[outerForms.length - 1] !== 'storage' ? outerForms.at(-1)! : innerForms[0]!
  const forms = [...outerForms.slice(0, -1), mid, ...innerForms.slice(1)]
  return withRoot(
    carrier<Outer, Inner>(
      [...outer.segments, ...inner.segments],
      Option.map(inner.ast, ast => ({
        ast,
        rawAst: Option.getOrUndefined(rawAstOf(inner)),
        option: holdsOption(inner),
        form: forms.at(-1)!,
      })),
      outer.node.bound,
      forms,
      underOption(outer) || holdsOption(outer) || underOption(inner),
      inner.node.set as PathRead['set'],
      anchor,
    ),
    rootOf(outer),
  )
}

/**
 * The value at `segments` under `from`, or none where a segment is missing.
 * `logical` reads through an `Option` to its value, or null for a none, as a
 * path built from a Schema does; otherwise storage is read, an `Option` included.
 */
export const readAt = (
  segments: ReadonlyArray<string>,
  from: unknown,
  logical: boolean,
): Option.Option<unknown> => {
  if (!logical) return readStored(segments, from)
  let current = from
  for (const segment of segments) {
    if (Option.isOption(current)) {
      if (Option.isNone(current)) return Option.some(null)
      current = current.value
    }
    if (current === null || current === undefined) return Option.some(null)
    if (isHeldList(current)) {
      const row = rowAtSegment(current, segment)
      if (Option.isNone(row)) return row
      current = row.value
      continue
    }
    if (typeof current !== 'object' || !Object.hasOwn(current, segment)) return Option.none()
    current = (current as Record<string, unknown>)[segment]
  }
  return Option.some(readHeld(current))
}

const getRaw = <Env, A>(path: Path<Env, A>, env: Env): Option.Option<A> => {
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
 * Read the value at `path` from `env`, or `Option.none()` if any segment is
 * missing. A Schema path reads logical values (`Option`, sets); a raw path reads storage.
 */
export const get = <Env, A>(path: Path<Env, A>, env: Env): Option.Option<A> => {
  const found = getRaw(path, env)
  const set = path.node.set
  return set === undefined ? found : (Option.map(found, set.read) as Option.Option<A>)
}

/**
 * `env` with `held`, the stored form the hold plan gave for a write at
 * `segments` (`holdOptionAst`), put there: the key left out for `leftOut`,
 * `env` itself where the place holds it already; a refusal throws.
 */
const storeHeld = <Env>(
  segments: ReadonlyArray<string>,
  env: Env,
  previous: Option.Option<unknown>,
  held: unknown,
): Env => {
  if (Node.isRefusal(held)) throw new Error(`[metakit] Path.set: ${held.detail}`)
  if (held === leftOut) {
    if (Option.isNone(previous)) return env
    const parentAt = segments.slice(0, -1)
    // A key left out is a struct's (`absentWriteOf`), so its parent, read at `previous`, is a record.
    const holder: unknown = Option.getOrNull(readStored(parentAt, env))
    if (typeof holder !== 'object' || holder === null) {
      throw new Error(
        `[metakit] Path.set: "${format(segments)}" has no record to leave its key out of`,
      )
    }
    const parent = { ...holder }
    Reflect.deleteProperty(parent, segments[segments.length - 1]!)
    // cast: a write at a place copies `env`'s own shape with one key left out
    return (parentAt.length === 0 ? parent : storeAt(parentAt, env, parent)) as Env
  }
  if (Option.isSome(previous) && Object.is(previous.value, held)) return env
  // cast: a write at a place copies `env`'s own shape with one value replaced
  return (segments.length === 0 ? held : storeAt(segments, env, held)) as Env
}

/**
 * Pure structural update at `path` inside `env`, returning `env` untouched when unchanged.
 * A logical `null` is stored as the place holds absence, or refused where it holds none;
 * a write beneath an ancestor that holds no value refuses (a `null` there is a no-op).
 */
export const set = <Env, A>(path: Path<Env, A>, env: Env, value: NoInfer<A>): Env => {
  if (path.node.bound !== undefined) {
    throw new Error(
      `[metakit] Path: "${format(path.segments)}" reads a fold's element, which is not a place to write`,
    )
  }
  const logical = Option.isSome(path.ast)
  const option = holdsOption(path)
  if (logical) {
    let current: unknown = env
    for (let index = 0; index < path.segments.length; index++) {
      if (Option.isOption(current)) {
        throw new Error(
          `[metakit] Path: "${format(path.segments)}" is inside the Option at "${format(path.segments.slice(0, index))}": write the whole value`,
        )
      }
      if (index === path.segments.length - 1) break
      const next = readStored([path.segments[index]!], current)
      // An ancestor holding no value (its key left out, null, undefined, a none) is not built: a null
      // written beneath it is the value read there already, and any other write refuses.
      if (Option.isNone(next) || readable(next.value) === null || next.value === undefined) {
        if (value === null) return env
        throw new Error(
          `[metakit] Path: "${format(path.segments)}" is beneath "${format(path.segments.slice(0, index + 1))}", which holds no value: write the whole value`,
        )
      }
      current = next.value
    }
  }
  const root = rootOf(path)
  const rawAst = rawAstOf(path)
  const planAst = Option.isSome(root) ? root.value.ast : Option.getOrUndefined(rawAst)
  if (planAst !== undefined) {
    const prevOpt = path.segments.length === 0 ? Option.some(env) : readStored(path.segments, env)
    const prevVal = Option.getOrUndefined(prevOpt)
    // A null is stored as the place holds absence, whatever else its Schema holds.
    if (value === null && Option.isSome(rawAst)) {
      return storeHeld(
        path.segments,
        env,
        prevOpt,
        holdOptionAst(null, rawAst.value, prevVal, Option.isSome(prevOpt)),
      )
    }
    const holdPlanOf = findHoldPlanOf(planAst)
    if (holdPlanOf !== undefined) {
      const targetSegs = Option.isSome(root) ? path.segments : []
      const plan = holdPlanOf(planAst, targetSegs)
      if (Option.isSome(plan)) {
        const held = plan.value.hold(value, prevVal, env, false)
        if (Node.isRefusal(held)) throw new Error(`[metakit] Path.set: ${held.detail}`)
        if (Option.isSome(prevOpt) && Object.is(prevOpt.value, held)) return env
        // cast: a write at a place copies `env`'s own shape with one value replaced
        return (path.segments.length === 0 ? held : storeAt(path.segments, env, held)) as Env
      }
    }
    if (Option.isSome(rawAst)) {
      return storeHeld(
        path.segments,
        env,
        prevOpt,
        holdOptionAst(value, rawAst.value, prevVal, Option.isSome(prevOpt)),
      )
    }
  }
  if (path.node.set !== undefined) {
    // cast: a write at a place copies `env`'s own shape with one value replaced
    return path.node.set.write(path.segments, env, value, option) as Env
  }
  if (path.segments.length === 0) {
    // cast: an empty path is the whole environment, so A and Env are the same type, which Path<Env, A> cannot say
    return Object.is(env, value) ? env : (value as unknown as Env)
  }
  const stored = option ? (value === null ? Option.none() : Option.some(value)) : value
  const existing = get(path, env)
  if (Option.isSome(existing) && Object.is(existing.value, value)) {
    return env
  }
  // cast: a write at a place copies `env`'s own shape with one value replaced
  return storeAt(path.segments, env, stored) as Env
}

/**
 * What a path reads: an `Option` reads as its value or null, and an absent/undefined field reads as null.
 * Distributive, so over a type parameter TypeScript reads it at the parameter's constraint.
 */
export type Read<A> = A extends null | undefined
  ? null
  : A extends Option.Option<infer T>
    ? Listed<T> | null
    : Listed<A>

/** A keyed list or declared set as a reader reads it: the list of its elements. */
type Listed<A> =
  A extends Keyed<infer Row, infer K, infer Q>
    ? KeyedArray<Row, K, Q>
    : A extends ReadonlySet<infer E>
      ? ReadonlyArray<E>
      : A

/**
 * Recursive typed accessor for `A`: plain object properties become nested
 * accessors, and every level is a `Path`. `Option` reads as its value or null.
 * Fields colliding with `Path` (`node`, `segments`, `ast`) use `Path.compose`.
 */
export type PathAccessor<Env, A, Writable extends boolean = false> = Accessor<
  Env,
  Read<A>,
  Writable
>

/**
 * The accessor over a value already read (`R`, a `Read` of something): a `Path`
 * with a field per field of `R`. A field of a parent that may be null may be
 * null (`R & null`). Exported so declaration emit and messages print it by name.
 */
export type Accessor<Env, R, Writable extends boolean = false> = (Writable extends true
  ? StatePath<Env, R>
  : Path<Env, R>) &
  FieldsOf<Env, NonNullable<R>, NonNullable<R>, R & null, Writable>

// Distributive in `A` so a type parameter's constraint picks the branch; the fields map `Whole`, so a union of structs keeps one accessor.
type FieldsOf<Env, A, Whole, N, Writable extends boolean> = A extends
  | ((...args: never) => unknown)
  | Date
  ? unknown
  : A extends ReadonlyArray<unknown>
    ? {
        // A tuple's fixed positions, `line[0]`; a list has none, so `list[i]` does not compile (#727).
        readonly [K in keyof Whole & `${number}`]: Accessor<Env, Read<Whole[K]> | N, Writable>
      }
    : A extends object
      ? {
          readonly [K in Exclude<keyof Whole & string, keyof Path<unknown, unknown>>]: Accessor<
            Env,
            Read<Whole[K]> | N,
            Writable
          >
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
  const anchor =
    bound !== undefined
      ? undefined
      : (path.node.root ?? (Option.isSome(ast) ? { at: path.segments, ast: ast.value } : undefined))
  return rootedAccessor<Env, A>(
    path.segments,
    Option.map(ast, schemaOf),
    bound === undefined ? undefined : (held ?? { binder: bound, open: () => true, name: 'Path' }),
    rootOf(path),
    formsAlong(path.node).slice(0, -1),
    anchor,
    // `ast` narrows what is read there (a variant), not how it is stored: an Option stays one.
    formsAlong(path.node).at(-1),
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
  rootedAccessor(
    segments,
    Option.map(ast, schemaOf),
    element,
    Option.none(),
    stored(segments),
    element === undefined && Option.isSome(ast)
      ? { at: Object.freeze([...segments]), ast: ast.value }
      : undefined,
  )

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
  above: ReadonlyArray<Node.HeldRead>,
  anchor?: Node.PathRoot,
  own: Node.HeldRead = 'storage',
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
    [...above, own === 'storage' ? formAtEnd(schema) : own],
    Option.exists(schema, ({ underOption }) => underOption),
    undefined,
    anchor,
  )
  const fieldOf = (name: string): Option.Option<PathSchema> =>
    Option.flatMap(schema, ({ field }) => field(name))
  const declares = (name: string): boolean => Option.isSome(fieldOf(name))
  const children = new Map<string, PathAccessor<Env, unknown>>() // state: this accessor's own child accessors, kept so a path read twice is one object; it dies with the accessor
  const baseRawAst = rawAstOf(base)
  const target: Record<PropertyKey, unknown> = withRoot(
    Object.assign(Object.create(pathProto), {
      [ExprTypeId]: base[ExprTypeId],
      [PathTypeId]: base[PathTypeId],
      [HoldsOption]: holdsOption(base),
      [UnderOption]: underOption(base),
      ...(Option.isSome(baseRawAst) ? { [RawAstKey]: baseRawAst.value } : {}),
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
        child = rootedAccessor<Env, unknown>(
          [...segments, prop],
          fieldOf(prop),
          element,
          root,
          formsAlong(base.node),
          anchor,
        )
        children.set(prop, child)
      }
      return child
    },
  }) as PathAccessor<Env, A>
}

/** Build a `PathAccessor` for any TypeScript type `Env` (e.g. `Path.of<AppModel>().account`). */
export const of = <Env>(): PathAccessor<Env, Env> =>
  rootedAccessor<Env, Env>([], Option.none(), undefined, Option.none(), [])

/** Build a `PathAccessor` for a single Schema's `Type`. */
export const forSchema = <S extends Schema.Top>(schema: S): PathAccessor<S['Type'], S['Type']> =>
  rootedAccessor<S['Type'], S['Type']>(
    [],
    Option.some(schemaOf(schema.ast)),
    undefined,
    Option.some(schema),
    [],
    { at: Object.freeze([]), ast: schema.ast },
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
): { readonly [K in keyof Shape & string]: PathAccessor<EnvOf<Shape>, Shape[K]['Type']> } =>
  Object.fromEntries(
    Object.entries(shape).map(([key, schema]) => [key, accessor([key], Option.some(schema.ast))]),
  ) as {
    readonly [K in keyof Shape & string]: PathAccessor<EnvOf<Shape>, Shape[K]['Type']>
  }

export const isPath = (value: unknown): value is AnyPath =>
  typeof value === 'object' && value !== null && PathTypeId in value
