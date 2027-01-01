/**
 * Typed, serializable paths into an environment (`Path<Env, A>`).
 *
 * Every `Path<Env, A>` is also an `Expr<Env, A>` (they share the same carrier
 * brand and `node` field), so paths drop straight into expressions while
 * `Transition.set` requires a path from the transition's state accessor.
 */
import { collapsed } from './collapsedAbsence.js'
import { endingAt, sameRead, type ReadPlan } from './readPlan.js'
import { Equal, Hash, Inspectable, Option, Pipeable } from 'effect'
import type { Schema, SchemaAST } from 'effect'
import { isTable } from './loweredTable.js'
import { isEffectOption } from './effectValue.js'
import type { KeyedArray, KeyedBy } from './keyedArray.js'
import type { Keyed } from './keyedList.js'
import * as Node from './node.js'
import { pathTermKey } from './nodeKey.js'
import { RawAstKey, rawAstOf, rootOf, StartKey, startOf, withRoot } from './pathRoot.js'
import { leftOut } from './absenceShape.js'
import { joinAt, refuseMixedUnder } from './pathJoin.js'
import { beforeOf } from './absenceWrite.js'
import { readOf, schemaOf, type PathRead, type PathSchema } from './pathReadOf.js'
import { format, readable, readAt as readStored, rowAtSegment, storeAt } from './pathStore.js'
import { readPresent } from './pathRead.js'
import { made } from './made.js'
import { freeze } from './platform.js'
import { keepOuter } from './readFormsJoin.js'
import { takenAst, takenSegments } from './nodeParts.js'
import {
  assertPath,
  ExprTypeId,
  isExpr,
  isPath,
  nodeOf as termNodeOf,
  pathNode,
  PathTypeId,
} from './term.js'
import { writePlanOf } from './writeHoldsOf.js'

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
export { EVERY, isLiteralPrefix, isPosition, isPrefix, meets, sameSegment } from './pathSegments.js'
export { formatPlace, Segment } from './storedPath.js'
// The held-value protocol a collection's own module reads through (a keyed list, a declared set):
// how a value is held, and reading and storing a value at a path's segments.
export {
  format,
  HeldListId,
  isHeldList,
  readable,
  readAt as readStored,
  /** The write whose read is `readStored`, for a module that writes by segments: the root itself where the value is there already. */
  setAt,
  storeAt,
  type HeldList,
} from './pathStore.js'
/** A caller's segments, each read once and held as text, for a module that then reads or writes by them. */
export { takenSegments } from './nodeParts.js'

export { ExprTypeId, isPath, PathTypeId }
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

declare const OwnMember: unique symbol

/**
 * The names a path goes through. Marked in the type, so that an operator over a
 * list does not take them for a field named `segments`.
 */
export interface OwnSegments extends ReadonlyArray<string> {
  readonly [OwnMember]: true
}

/** A list no path has as its `segments`. */
export type OfNoPath = { readonly [OwnMember]?: never }

/**
 * A typed lens into `Env` producing `A`. Subtype of `Expr<Env, A>`.
 */
export interface Path<Env, A> extends Expr<Env, A> {
  readonly [PathTypeId]: {
    readonly env: (env: Env) => void
    readonly out: () => A
  }
  readonly node: Node.PathNode
  readonly segments: OwnSegments
  readonly ast: Option.Option<SchemaAST.AST>
}

export type AnyPath = Path<never, unknown>

/** The node of an expression or path, while its binders are in scope. */
export const nodeOf: <T extends Expr<never, unknown>>(term: T) => T['node'] = termNodeOf

/** The names from the path’s root to its field. */
export const segmentsOf = (path: AnyPath): OwnSegments => {
  assertPath(path)
  return path.segments
}

/** The Schema declared at the path, which can differ from what its node reads. */
export const astOf = (path: AnyPath): Option.Option<SchemaAST.AST> => {
  assertPath(path)
  return path.ast
}

declare const FieldTypeId: unique symbol
declare const ElementTypeId: unique symbol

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
} & { readonly [ElementTypeId]?: E }

/** Any one field of `E`, those with a name of a path's own too. */
export type AnyFieldOf<E> = { readonly [K in keyof E & string]: Field<E, K> }[keyof E & string]

/** Picks field `K` of an element `E`: `each => each.sku`. */
export type Selector<E, K extends keyof E & string> = (each: Fields<E>) => Field<E, K>

/** A path rooted in the state slice of a transition. */
export type StatePath<Env, A> = Path<Env, A> & { readonly [StatePathTypeId]: true }

/** What every path has beside its data, each marked as its `segments` are (`rootedAccessor`). */
const pathProto = /*#__PURE__*/ (() => {
  const members = {
    pipe(this: unknown) {
      return Pipeable.pipeArguments(this, arguments)
    },
    toJSON(this: { readonly segments: ReadonlyArray<string> }) {
      return { _id: 'metakit/Path', path: format(this.segments) }
    },
    toString(this: { readonly segments: ReadonlyArray<string> }) {
      return `Path(${format(this.segments)})`
    },
    [Equal.symbol](this: AnyPath, that: unknown): boolean {
      if (!isExpr(that)) return false
      const left = pathNode(this)
      const right = that.node
      return right._tag === 'Path' && pathTermKey(left) === pathTermKey(right)
    },
    [Hash.symbol](this: AnyPath): number {
      return Hash.string(pathTermKey(pathNode(this)))
    },
    [Inspectable.NodeInspectSymbol](this: { readonly segments: ReadonlyArray<string> }) {
      return `Path(${format(this.segments)})`
    },
  }
  for (const member of Object.values(members)) made('path-member', member)
  return members
})()

/** Whether the path's value is an `Option`, read from its Schema when it was built (`readOf`). */
const HoldsOption: unique symbol = Symbol.for('metakit/Path.holdsOption') // global: read only off a path this copy made (`isPath`), so it proves nothing by itself

const holdsOption = (path: object): boolean =>
  (path as { readonly [HoldsOption]?: boolean })[HoldsOption] === true

/** Whether an `Option` lies above the path's end, read from its Schema when it was built and carried by `compose`. */
const UnderOption: unique symbol = Symbol.for('metakit/Path.underOption') // global: same reason as HoldsOption

const isUnder = (path: object): boolean =>
  (path as { readonly [UnderOption]?: boolean })[UnderOption] === true

/** Whether the path descends through an `Option`: a write under it has no place to go (`Path.set`), and `Transition.lift` refuses it. */
export const underOption = (path: object): boolean => isPath(path) && isUnder(path)

/** Every position of a read of `segments` taken as storage: no Schema is carried above its end. */
const stored = (segments: ReadonlyArray<string>): ReadonlyArray<Node.HeldRead> =>
  segments.map(() => 'storage')

/** How a read takes the value at the end of a path over `read`: storage where it has no Schema. */
const formAtEnd = (read: Option.Option<PathRead>): Node.HeldRead =>
  Option.isSome(read) ? read.value.form : 'storage'

/**
 * A `Path` over `read`, what was read of its Schema; none for a path of raw
 * segments. `forms` is how each position is read, the environment first and
 * the end last, from the Schemas the accessors on the way were built from.
 * `given` is the Schema of what the term gives, where that is not the place's
 * own: only a join puts a read that converts at a place with a Schema, so only
 * `compose` asks `resultOf`, and a page that builds paths alone loads no walk
 * over a Schema. It is no term yet: whoever hands it out calls `finished`.
 */
const carrier = <Env, A>(
  segments: ReadonlyArray<string>,
  read: Option.Option<PathRead>,
  bound: Node.Binder | undefined,
  forms: ReadPlan,
  under = false,
  root?: Node.PathRoot,
  start?: Node.PathRoot,
  given: Option.Option<SchemaAST.AST> = Option.map(read, ({ ast }) => ast),
): Path<Env, A> => {
  const ast = Option.map(read, ({ ast }) => ast)
  const rawAst = Option.isSome(read) ? (read.value.rawAst ?? read.value.ast) : undefined
  const node = Node.Path({
    segments,
    // The path keeps what the place declares; the term says what its read gives.
    ast: given,
    ...(bound === undefined ? {} : { bound }),
    ...(bound === undefined && root !== undefined ? { root } : {}),
    forms,
  })
  return Object.assign(Object.create(pathProto) as Path<Env, A>, {
    // cast: the type ids are phantom brands that exist only in the type, so no value is read from them
    [ExprTypeId]: undefined as never,
    [PathTypeId]: undefined as never,
    [HoldsOption]: Option.exists(read, ({ option }) => option),
    [UnderOption]: under,
    ...(rawAst === undefined ? {} : { [RawAstKey]: rawAst }),
    ...(start === undefined ? {} : { [StartKey]: start }),
    node,
    segments: node.segments,
    ast,
  })
}

/** A derived path must stop exposing its node when the body that made its source closes. */
const finished = <P extends AnyPath>(path: P, source?: AnyPath): P => {
  if (source !== undefined && path.node.bound !== undefined)
    scopeNode(path, path.node, elementOf(source))
  return made('path', path)
}

/** Construct a `Path` from raw segments and an optional Schema AST; with `bound`, a read of that binder's element. */
export const make = <Env, A>(
  segments: ReadonlyArray<string>,
  ast: Option.Option<SchemaAST.AST> = Option.none(),
  bound?: Node.Binder,
): Path<Env, A> => {
  const held = takenSegments(segments)
  const heldAst = takenAst(ast)
  const read = Option.map(heldAst, readOf)
  return finished(carrier(held, read, bound, endingAt([...stored(held), formAtEnd(read)], heldAst)))
}

/** The identity path `Env -> Env`. */
export const root = <Env>(
  ast: Option.Option<SchemaAST.AST> = Option.none(),
): Path<Env, Read<Env>> => make<Env, Read<Env>>([], ast)

/** Field path `Env -> Env[K]` for a direct property of `Env`. */
export const field = <Env extends object, K extends keyof Env & string>(
  key: K,
  ast: Option.Option<SchemaAST.AST> = Option.none(),
): Path<Env, Read<Env[K]>> => make<Env, Read<Env[K]>>([key], ast)

/**
 * The path of the field `name`, declared as `ast`, of the record `path` reads:
 * read on the way as `path` is, as `compose` gives it.
 */
export const child = <Env, A>(
  path: Path<Env, A>,
  name: string,
  ast: SchemaAST.AST,
): Path<Env, unknown> => {
  const node = pathNode(path)
  const read = Option.map(takenAst(Option.some(ast)), readOf)
  const segments = [...path.segments, name]
  refuseMixedUnder(path, segments)
  return finished(
    carrier(
      segments,
      read,
      node.bound,
      endingAt([...Node.formsAlong(node), formAtEnd(read)], Option.some(ast)),
      underOption(path) || holdsOption(path),
    ),
    path,
  )
}

/** Compose `Outer -> Mid` with a relative path `Mid -> Inner`. For a bound inner read use `Expr.lift`. */
export function compose<Outer, Mid, Inner>(
  outer: StatePath<Outer, ReadOf<Mid>>,
  inner: Path<Mid, Inner>,
): StatePath<Outer, Inner>
export function compose<Outer, Mid, Inner>(
  outer: Path<Outer, ReadOf<Mid>>,
  inner: Path<Mid, Inner>,
): Path<Outer, Inner>
export function compose<Outer, Mid, Inner>(
  outer: Path<Outer, ReadOf<Mid>>,
  inner: Path<Mid, Inner>,
): Path<Outer, ReadOf<Mid>> | Path<Outer, Inner> {
  const from = pathNode(outer)
  const along = pathNode(inner)
  if (along.bound !== undefined)
    throw new Error(
      '[metakit] Path.compose: a bound element is not a relative path. Use Expr.lift for reads.',
    )
  const { forms } = Node.placedForms(Node.formsAlong(from), along.forms)
  // The declaration is a property of the place. The conversion belongs to the suffix.
  const identity = keepOuter(outer, along)
  // A root takes no step, so a place read by its Schema composed with one is that place.
  if (
    identity &&
    (sameRead(from.forms, forms) || (Option.isSome(from.ast) && from.forms.terminal === 'declared'))
  )
    return outer
  const end = identity ? outer : inner
  const join = joinAt(outer)
  if (!identity) join.within([...outer.segments, ...inner.segments])
  return finished(
    withRoot(
      carrier<Outer, Inner>(
        [...outer.segments, ...inner.segments],
        Option.map(end.ast, ast => ({
          ast,
          rawAst: Option.getOrUndefined(rawAstOf(end)),
          option: holdsOption(end),
          form: forms.positions.at(-1)!,
        })),
        from.bound,
        forms,
        underOption(outer) || (!identity && (holdsOption(outer) || underOption(inner))),
        join.anchor,
        identity ? Option.getOrUndefined(startOf(outer)) : undefined,
        join.resultOf(forms, end.ast),
      ),
      rootOf(outer),
    ),
    outer,
  )
}

/**
 * Read the value at `path` from `env`, or `Option.none()` if any segment is missing. A path built from a
 * Schema reads as evaluation reads it, to every depth, also under a part the Schema says nothing of, and throws where evaluation refuses the value;
 * a path made of segments alone (`Path.make`) reads storage.
 */
export const get = <Env, A>(path: Path<Env, A>, env: Env): Option.Option<A> => {
  const node = pathNode(path)
  let current: unknown = env
  if (node.bound !== undefined) {
    const element = Node.held(env, node.bound)
    if (Option.isNone(element)) return Option.none()
    current = element.value
  }
  // cast: the value at a path of `A` is an `A`; the read walks storage, which has no type
  if (Option.isNone(path.ast) && Option.isNone(rootOf(path)))
    return readStored(path.segments, current) as Option.Option<A>
  const read = readPresent(current, node)
  if (Option.isSome(read) && Node.isRefusal(read.value))
    throw new Error(`[metakit] Path.get: ${read.value.detail}`)
  return read as Option.Option<A>
}

/**
 * `env` with `held`, the stored form the writer's plan gave for a write at
 * `segments` (`writePlanOf`), put there: the key left out for `leftOut`,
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
export const set = <Env, A, S = unknown>(
  path: Path<Env, A> & StoredAt<S>,
  env: Env,
  value: NoInfer<A | Held<S>>,
): Env => {
  if (pathNode(path).bound !== undefined) {
    throw new Error(
      `[metakit] Path: "${format(path.segments)}" reads a fold's element, which is not a place to write`,
    )
  }
  const logical = Option.isSome(path.ast)
  const option = holdsOption(path)
  if (logical) {
    let current: unknown = env
    for (let index = 0; index < path.segments.length; index++) {
      if (isEffectOption(current)) {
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
  if (Option.isSome(root) || Option.isSome(rawAst)) {
    const prevOpt = path.segments.length === 0 ? Option.some(env) : readStored(path.segments, env)
    // The writer's plan, as every door that writes runs it: from the root, which tells a variant's
    // field by the state's tag, else from the place's own Schema.
    const plan = Option.orElse(
      Option.flatMap(root, ({ ast }) => writePlanOf(ast, path.segments)),
      () => Option.flatMap(rawAst, ast => writePlanOf(ast, [])),
    )
    const held = Option.isSome(plan)
      ? plan.value.writeHolds.hold(value, beforeOf(prevOpt), env)
      : value
    return storeHeld(path.segments, env, prevOpt, held)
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
  : A extends string | number | boolean | bigint | symbol
    ? A
    : A extends Option.Option<infer T>
      ? Read<T> | null
      : A extends Keyed<infer Row, infer K, infer Q>
        ? KeyedArray<Read<Row>, K, Q, A>
        : A extends ReadonlySet<infer E>
          ? ReadonlyArray<Read<E>>
          : A extends Whole
            ? A
            : A extends KeyedArray<infer Row, infer K, infer Q, infer H>
              ? typeof KeyedBy extends keyof A
                ? KeyedArray<Read<Row>, K, Q, H>
                : { readonly [K in keyof A]: Read<A[K]> }
              : A extends object
                ? { readonly [K in keyof A]: Read<A[K]> }
                : A

/** A value a term has no parts for. */
type Whole = ((...args: never) => unknown) | Date | ArrayBufferView | Pipeable.Pipeable

/** What a value already read holds at `K`: null where its record leaves the field out. */
export type FieldOf<R, K extends keyof R> =
  {} extends Pick<R, K>
    ? {} extends Record<K, unknown>
      ? R[K]
      : Exclude<R[K], undefined> | null
    : R[K]

/**
 * What a path may give for a term over `Child`, a stored type, to be placed there: `Child` as a
 * path reads it, or `Child` itself where the path was typed by hand (`Path.make<State, Child>`).
 * The term says what `Child` is; the path is held to it.
 */
export type ReadOf<Child> = NoInfer<Read<Child> | Child>

/**
 * Recursive typed accessor for `A`: plain object properties become nested
 * accessors, and every level is a `Path`. `Option` reads as its value or null.
 * A name `Path` has itself (`node`, `segments`, `ast`, `pipe`, `toString`,
 * `toJSON`) is the path's own, whatever the Schema declares: read a field so
 * named with `Path.at(path, 'segments')`.
 */
export type PathAccessor<Env, A, Writable extends boolean = false> = Accessor<
  Env,
  Read<A>,
  Writable,
  A
>

/** Phantom symbol carrying the type a place holds, where its path was typed from a Schema or a stored type. */
declare const Stored: unique symbol

/**
 * A path to a place that holds `S`, or a term whose record is of a Schema that does. A write takes
 * that beside what a read of the place gives, so a value of the place's own Schema type is written as
 * it is, and a kept row is typed as it is stored; a term takes only what is read.
 */
export interface StoredAt<S> {
  readonly [Stored]?: S
  /** Every term has one: a term that says nothing of a place is still taken where one may say it. */
  readonly node?: unknown
}

/** A place that holds a scalar holds what is read of it: its path says nothing more. */
export type PlaceHolds<S> = unknown extends S
  ? unknown
  : [S] extends [string | number | boolean | bigint | symbol | null | undefined]
    ? unknown
    : StoredAt<S>

/**
 * `ExprInput`, where a term may also say what it is stored as. Only a term does: a literal is an arm
 * by itself, so of several literals `A` is inferred as every one of them.
 */
export type Operand<Env, A, S> = (Expr<Env, A> & StoredAt<S>) | (Path<Env, A> & StoredAt<S>) | A

/** What the record a Schema makes says beside its read: nothing where the two are one type. */
export type StoredRecord<S> = [S, Read<S>] extends [Read<S>, S] ? unknown : StoredAt<S>

/** What a choice between a term that reads as `A` and one that reads as `B` is stored as, where one of them says. */
export type StoredEither<S, A, T, B> = unknown extends S
  ? unknown extends T
    ? unknown
    : PlaceHolds<A | T>
  : PlaceHolds<S | (unknown extends T ? B : T)>

/** What a term that gives the value of a place holding `S`, or none, is stored as: none as the place holds it. */
export type StoredOrNone<S> = unknown extends S
  ? unknown
  : [Extract<S, null | undefined | Option.None<unknown>>] extends [never]
    ? PlaceHolds<S | null>
    : StoredAt<S>

declare const Passed: unique symbol

/**
 * What a data-last branch is handed to stand for the place of a value not yet given: what gives it
 * back is stored as that place holds it.
 */
export interface Passed {
  readonly [Passed]: true
}

/** `S`, with the place that `Passed` stood for put in: `SA`. */
export type Through<S, SA> = unknown extends S
  ? unknown
  : Passed extends S
    ? SA | Exclude<S, Passed>
    : S

/** What a term that reads a place holding `S` is stored as where it is known to be there. */
export type StoredPresent<S> = unknown extends S
  ? unknown
  : S extends null | undefined
    ? never
    : S extends Option.Option<infer T>
      ? T
      : S

/** `StoredEither` over every arm of a choice: `T` is the union of the arms, terms and literals. */
export type StoredArms<T> = [ArmStores<T>] extends [never]
  ? unknown
  : PlaceHolds<ArmStores<T> | ArmReads<T>>

type ArmStores<T> = T extends StoredAt<infer S> ? (unknown extends S ? never : S) : never

/** What the arms that say nothing of a place read as. */
type ArmReads<T> =
  T extends Expr<never, infer A>
    ? T extends StoredAt<infer S>
      ? unknown extends S
        ? A
        : never
      : A
    : T

/** What a write takes at a place that holds `S`, beside what is read there; nothing where the path does not say. */
export type Held<S> = unknown extends S ? never : S

/** What a place that holds `S` holds at `K`, under an Option too; nothing for a value with no such field. */
type StoredField<S, K> = unknown extends S
  ? unknown
  : S extends Option.Option<infer T>
    ? StoredField<T, K>
    : S extends null | undefined
      ? never
      : K extends keyof S
        ? Exclude<S[K], undefined>
        : never

/** The element of the list a place holds as `S`. */
export type StoredElement<S, I = number> = unknown extends S
  ? never
  : S extends Option.Option<infer T>
    ? StoredElement<T, I>
    : S extends Keyed<infer Row, string, unknown>
      ? Row
      : S extends ReadonlyArray<unknown>
        ? ElementAt<S, I>
        : never

/** The element at `I` of a tuple, where `I` names one of its positions; else any element. */
type ElementAt<S extends ReadonlyArray<unknown>, I> = I extends number
  ? `${I}` extends keyof S
    ? S[`${I}`]
    : S[number]
  : S[number]

/**
 * The accessor over a value already read (`R`, a `Read` of something): a `Path`
 * with a field per field of `R`. A field of a parent that may be null may be
 * null (`R & null`). Exported so declaration emit and messages print it by name.
 */
export type Accessor<Env, R, Writable extends boolean = false, S = unknown> = (Writable extends true
  ? StatePath<Env, R>
  : Path<Env, R>) &
  PlaceHolds<S> &
  FieldsOf<Env, NonNullable<R>, NonNullable<R>, R & null, Writable, S>

/** The keys `A` names, where an index signature of any text beside them makes its `keyof` `string`. */
type NamedKeys<A> = keyof { [K in keyof A as string extends K ? never : K]: unknown } & string

/** The named fields beside such a signature, which the fields by `keyof` read as the signature's. */
type NamedFields<Env, Whole, N, Writable extends boolean, S> = string extends keyof Whole
  ? {
      readonly [
        K in Exclude<NamedKeys<Whole>, keyof Path<unknown, unknown>> & keyof Whole
      ]: Accessor<Env, FieldOf<Whole, K> | N, Writable, StoredField<S, K>>
    }
  : unknown

// Distributive in `A` so a type parameter's constraint picks the branch; the fields map `Whole`, so a union of structs keeps one accessor.
type FieldsOf<Env, A, Whole, N, Writable extends boolean, S> = A extends
  | ((...args: never) => unknown)
  | Date
  ? unknown
  : A extends ReadonlyArray<unknown>
    ? {
        // A tuple's fixed positions, `line[0]`; a list has none, so `list[i]` does not compile (#727).
        readonly [K in keyof Whole & `${number}`]: Accessor<
          Env,
          FieldOf<Whole, K> | N,
          Writable,
          StoredField<S, K>
        >
      }
    : A extends object
      ? {
          readonly [K in Exclude<keyof Whole & string, keyof Path<unknown, unknown>>]: Accessor<
            Env,
            FieldOf<Whole, K> | N,
            Writable,
            StoredField<S, K>
          >
        } & NamedFields<Env, Whole, N, Writable, S>
      : unknown

/** The element a body's accessor reads: its binder, whether the body is still being built, and who builds it. */
export interface Element {
  readonly binder: Node.Binder
  readonly open: () => boolean
  readonly name: string
}

const ElementKey: unique symbol = Symbol('metakit/Path.element')

// Aliases share a lifetime. Reflection can see the element, but must never reopen it.
const heldElement = ({ binder, open, name }: Element): Element => freeze({ binder, open, name })

const elementOf = (path: AnyPath & { readonly [ElementKey]?: Element }) =>
  Object.hasOwn(path, ElementKey) ? path[ElementKey] : undefined

const scopeNode = (
  target: object,
  node: Node.PathNode,
  element: Element | undefined,
  ambiguity?: string,
): void => {
  if (element === undefined && ambiguity !== undefined)
    throw new Error(`[metakit] Path: ${ambiguity}`)
  if (element !== undefined) Object.defineProperty(target, ElementKey, { value: element })
  Object.defineProperty(target, 'node', {
    enumerable: true,
    get: () => {
      if (element !== undefined && !element.open()) {
        const read = ['element', ...node.segments].join('.')
        throw new Error(
          `[metakit] ${element.name}: "${read}" reads the element of a body that has returned; build what reads it inside that body`,
        )
      }
      if (ambiguity !== undefined) throw new Error(`[metakit] Path: ${ambiguity}`)
      return node
    },
  })
}

/**
 * An accessor over `ast` at `path`'s place, which reads the same element
 * where `path` reads one, and refuses to be used when `path` would.
 */
export const reroot = <Env, A>(
  path: Path<Env, unknown>,
  ast: Option.Option<SchemaAST.AST>,
): PathAccessor<Env, A> => {
  const { bound, root } = pathNode(path)
  const end = takenAst(ast)
  const held = elementOf(path)
  const anchor =
    bound !== undefined
      ? undefined
      : (root ?? (Option.isSome(end) ? { at: path.segments, ast: end.value } : undefined))
  return rootedAccessor<Env, A>(
    path.segments,
    Option.map(end, schemaOf),
    bound === undefined
      ? undefined
      : (held ?? heldElement({ binder: bound, open: () => true, name: 'Path' })),
    rootOf(path),
    Node.formsAlong(path.node).slice(0, -1),
    anchor,
    // `ast` narrows what is read there (a variant), not how it is stored: an Option stays one.
    Node.formsAlong(path.node).at(-1),
    Option.isSome(end) && end.value !== Option.getOrUndefined(path.ast)
      ? { at: path.segments, ast: end.value }
      : Option.getOrUndefined(startOf(path)),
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
): PathAccessor<Env, A> => {
  const at = takenSegments(segments)
  const end = takenAst(ast)
  const start = Option.isSome(end) ? { at, ast: end.value } : undefined
  return rootedAccessor(
    at,
    Option.map(end, schemaOf),
    element === undefined ? undefined : heldElement(element),
    Option.none(),
    stored(at),
    element === undefined ? start : undefined,
    'storage',
    element === undefined ? undefined : start,
  )
}

/** An accessor's own way to a field by name (`at`), which no field can shadow. */
const ChildKey: unique symbol = Symbol('metakit/Path.child')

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
  start?: Node.PathRoot,
): PathAccessor<Env, A> => {
  if (Option.isSome(schema)) {
    const why = collapsed({
      isNullableOption: schema.value.nullableOption,
      isNestedOption: schema.value.nestedOption,
    })
    if (why !== undefined) throw new Error(`[metakit] Path: "${format(segments)}" is ${why}`)
  }
  const base = carrier<Env, A>(
    segments,
    schema,
    element?.binder,
    endingAt(
      [...above, own === 'storage' ? formAtEnd(schema) : own],
      Option.map(schema, part => part.ast),
    ),
    Option.exists(schema, ({ underOption }) => underOption),
    anchor,
  )
  const fieldOf = (name: string): Option.Option<PathSchema> =>
    Option.flatMap(schema, ({ at }) => at(name))
  const declares = (name: string): boolean =>
    Option.exists(schema, ({ field }) => field(name).kind === 'declared')
  const children = new Map<string, PathAccessor<Env, unknown>>() // state: this accessor's own child accessors, kept so a path read twice is one object; it dies with the accessor
  const childAt = (name: string): PathAccessor<Env, unknown> => {
    let child = children.get(name)
    if (child === undefined) {
      child = rootedAccessor<Env, unknown>(
        [...segments, name],
        fieldOf(name),
        element,
        root,
        Node.formsAlong(base.node),
        anchor,
        'storage',
        start,
      )
      children.set(name, child)
    }
    return child
  }
  const baseRawAst = rawAstOf(base)
  const target: Record<PropertyKey, unknown> = withRoot(
    Object.assign(Object.create(pathProto), {
      [ExprTypeId]: base[ExprTypeId],
      [PathTypeId]: base[PathTypeId],
      [HoldsOption]: holdsOption(base),
      [UnderOption]: isUnder(base),
      ...(Option.isSome(baseRawAst) ? { [RawAstKey]: baseRawAst.value } : {}),
      ...(start === undefined ? {} : { [StartKey]: start }),
      [ChildKey]: childAt,
      // Marked, so that each is refused where a value is asked for: a field of the name was meant.
      segments: made('path-member', [...base.segments]),
      ast: Option.match(base.ast, {
        onNone: () => base.ast,
        onSome: each => made('path-member', Option.some(each)),
      }),
    }),
    root,
  )
  scopeNode(target, base.node, element, Option.getOrUndefined(schema)?.ambiguity)
  const read = new Proxy(target, {
    get(obj, prop, receiver) {
      if (
        typeof prop === 'symbol' ||
        Object.hasOwn(obj, prop) ||
        // As the types say: these are a path's own, whatever its Schema declares. `at` reads such a field.
        Object.hasOwn(pathProto, prop)
      ) {
        return Reflect.get(obj, prop, receiver)
      }
      if (!children.has(prop)) {
        // `$.board[input.cell]`: JavaScript names the key by the expression's text, which no
        // element has, so the read would be null wherever it runs (#727).
        if (COERCED_EXPR.test(prop) && !declares(prop)) {
          throw new Error(
            `[metakit] Path: "${format(segments)}" is indexed by the expression ${prop}, which a path cannot hold; read the element with Arr.at(list, index)`,
          )
        }
        // Promise resolution probes then. An unsupported key must not become a schema-free path.
        if (prop === 'then' && Option.isSome(schema) && Option.isNone(fieldOf(prop)))
          return undefined
      }
      return childAt(prop)
    },
  }) as PathAccessor<Env, A>
  return made('path', read, target)
}

/** The names `at` takes of a value `R`: its fields', and any where nothing is known of `R`. */
type FieldNameOf<R> = unknown extends R ? string : keyof NonNullable<R> & string

/** What a path to field `K` of `R` reads: null too where `R` may be null. */
type FieldRead<R, K> = unknown extends R
  ? unknown
  : K extends keyof NonNullable<R>
    ? FieldOf<NonNullable<R>, K> | (R & null)
    : never

/**
 * The field `name` of what `path` reads, as `path[name]` gives it: the way to a
 * field whose name a path has itself (`node`, `segments`, `ast`, `pipe`,
 * `toString`, `toJSON`), and to one whose name is known only at run time.
 */
export function at<Env, R, K extends FieldNameOf<R>>(
  path: StatePath<Env, R>,
  name: K,
): Accessor<Env, FieldRead<R, K>, true>
export function at<Env, R, K extends FieldNameOf<R>>(
  path: Path<Env, R>,
  name: K,
): Accessor<Env, FieldRead<R, K>>
export function at<E, K extends keyof E & string>(
  each: { readonly [ElementTypeId]?: E },
  name: K,
): Field<E, K>
export function at(path: object, name: string): AnyPath {
  assertPath(path)
  const child: ((name: string) => AnyPath) | undefined = Reflect.get(path, ChildKey)
  if (child !== undefined) return child(name)
  // A path given with its Schema is read under as an accessor over that Schema is.
  return Option.isSome(path.ast)
    ? at(
        reroot(
          path,
          Option.orElse(rawAstOf(path), () => path.ast),
        ),
        name as never,
      )
    : compose(path, make([name]))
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
