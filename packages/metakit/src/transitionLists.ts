/** Ways of writing a list held in the state. */
import { Option, SchemaAST } from 'effect'
import type { Keyed } from './keyedList.js'
import { HeldListId, unheld } from './nodeText.js'
import { declaredFieldOf } from './fieldSelector.js'
import * as Node from './node.js'
import {
  appendOp,
  bodyOf,
  checkBody,
  elementAst,
  excludeOp,
  includeOp,
  moveOp,
  rowsOver,
  within,
  type Each,
} from './ops/arr.js'
import { withCall, type PositionFor, type ValueAt } from './ops/arrIndex.js'
import { keyDeclarationOfNode, type KeyedBy } from './ops/arrKeyed.js'
import type { SelectedKey, Selection, StructuredKey } from './keySelection.js'
import { anyFold, keepFold, patchFold } from './ops/folds.js'
import { andOp, notOp } from './ops/bool.js'
import { isExpr, toNode, wrap, type ExprInput, type NoInferEach } from './ops/core.js'
import { isOp } from './ops/eq.js'
import * as Path from './path.js'
import type { StatePath } from './path.js'
import {
  targetOf,
  type NoSupplied,
  type TransitionEnv,
  type WriteEquation,
} from './transitionShape.js'

type List<State, Input, Supplied, E> = StatePath<
  TransitionEnv<State, Input, Supplied>,
  ReadonlyArray<E>
>

type Test<State, Input, Supplied, E> = (
  each: Each<E>,
) => ExprInput<TransitionEnv<State, Input, Supplied>, boolean | null>

/** A field's value as a path reads it, or, for a keyed list, the held list itself (stored as the held table). */
type FieldInput<Env, A> = ExprInput<
  Env,
  Path.Read<A> | (A extends Keyed<unknown, string, unknown> ? A : never)
>

/**
 * An element given to a list write: an expression for the whole element, or one per field. An
 * element that is itself a keyed list is its held value, a path to one, or the array of its rows;
 * the list stores it as the held table.
 */
export type ElementInput<Env, E> =
  | ExprInput<Env, E>
  | ExprInput<Env, Path.Read<E>>
  | (E extends Keyed<unknown, string, unknown>
      ? never
      : E extends Readonly<Record<string, unknown>>
        ? { readonly [K in keyof E]: FieldInput<Env, E[K]> }
        : never)

/** The node of an element: the expression, or a record of field names to values. */
const elementNodes = (
  element: unknown,
):
  | { readonly whole: Node.Node }
  | { readonly fields: ReadonlyArray<readonly [string, Node.Node]> } =>
  isExpr(element) ||
  element === null ||
  typeof element !== 'object' ||
  Array.isArray(element) ||
  HeldListId in element
    ? { whole: toNode(unheld(element)) }
    : {
        fields: Object.entries(element as Record<string, unknown>).map(
          ([name, value]) => [name, toNode(unheld(value))] as const,
        ),
      }

/** The fields a `patch` sets of an element, each from an expression over it: no other key compiles. */
export type Patch<Env, E> = { readonly [F in keyof E]?: FieldInput<Env, E[F]> }

/**
 * What `patch` and `patchWhere` set of each element they change, built over the element. The
 * callback's return is a `const` parameter `P` bounded by `PatchBound`: typed straight as a
 * `Patch<…, E>` it is checked while `E` is still being inferred, which widens a literal
 * (`'B'` to `string`) in a field the element's Schema holds as a literal or a union tag.
 */
type PatchOf<E, P> = (each: Each<NoInfer<E>>) => P

/** The bound a patch's return must meet: the element's fields, each as a path reads it. */
type PatchBound<State, Input, Supplied, E> = Patch<
  TransitionEnv<State, Input, Supplied>,
  NoInfer<E>
>

const write = <State, Input, E, Supplied>(
  list: List<State, Input, Supplied, E>,
  name: string,
  value: Node.Node,
): WriteEquation<State, Input, ReadonlyArray<E>, Supplied> => ({
  _tag: 'WriteEquation',
  target: targetOf(list, name),
  value: wrap(value),
})

/**
 * The field a keyed list write finds elements by: `{ key: each => each.sku }`.
 * `remove`, `patch` and `move` take it in an overload of its own, where `K` has
 * no default: a default fixed before the selector is read would type `value`
 * by the `id` an element may lack.
 */
type KeyOption<E, K extends keyof E & string> = { readonly key: Path.Selector<NoInfer<E>, K> }

type AnyKeyOption = { readonly key?: (each: never) => unknown }
/** A key field as a path reads it: an `Option` is its value or null. Spread over a union, since a key written before its selector is typed by every field the selector could pick. */
type HeldKey<A> = A extends Option.Option<infer Value> ? Value | null : A

/** The value a keyed write compares field `K` of each element with: a field held as an `Option` is compared by its value, as a path reads it. */
type KeyValue<State, Input, Supplied, E, K extends keyof E> = ExprInput<
  TransitionEnv<State, Input, Supplied>,
  NoInfer<[K] extends [never] ? never : HeldKey<E[K]>>
>

/** The name of the key field `options` selects of the list's element: `id` where it selects none. */
// Each is a Proxy over the element, so a field of it is read by name at run time.
const eachField = (each: Each<unknown>, key: string): Each<unknown> => Reflect.get(each, key)

type DeclaredValue<State, Input, Supplied, E, K> = ExprInput<
  TransitionEnv<State, Input, Supplied>,
  NoInfer<
    [K] extends [never]
      ? HeldKey<E['id' & keyof E]>
      : K extends Selection
        ? SelectedKey<K>
        : HeldKey<E[K & keyof E]>
  >
>

const keyOfList = (list: Node.Node, options: AnyKeyOption | undefined, name: string) => {
  const declared = keyDeclarationOfNode(list)
  if (options?.key === undefined) {
    return declared ?? { field: 'id', structured: undefined }
  }
  const given = declaredFieldOf(elementAst(list), options.key, `Transition.${name}`)
  if (declared !== undefined && (declared.structured !== undefined || declared.field !== given)) {
    throw new Error(
      `[metakit] Transition.${name}: the list declares key "${declared.field}" with Arr.keyed; cannot override with "${given}"`,
    )
  }
  return { field: given, structured: undefined }
}

/** The path of the key field of the element `binder` holds. */
const keyOf = (binder: Node.Binder, key: string): Node.Node =>
  Node.Path({ segments: [key], ast: Option.none(), bound: binder })

const boundKey = (
  binder: Node.Binder,
  field: string,
  structured: StructuredKey | undefined,
): Node.Node =>
  structured === undefined ? keyOf(binder, field) : structured.term(key => keyOf(binder, key))

/** The fields of a list's element its Schema holds as an Effect `Option`. */
const optionFields = (list: Node.Node): ReadonlySet<string> =>
  new Set(
    Option.match(elementAst(list), {
      onNone: () => [],
      onSome: ast =>
        SchemaAST.isObjects(ast)
          ? ast.propertySignatures.flatMap(property =>
              typeof property.name === 'string' && Option.isSome(Path.optionInner(property.type))
                ? [property.name]
                : [],
            )
          : [],
    }),
  )

const recordFields = (
  node: Node.Node,
): Option.Option<ReadonlyArray<readonly [string, Node.Node]>> => {
  if (!Node.$is('Call')(node) || Node.isForeign(node.op) || node.op.id !== 'rec.make')
    return Option.none()
  const [spec, ...values] = node.args
  return spec !== undefined &&
    Node.$is('Lit')(spec) &&
    Array.isArray(spec.value) &&
    spec.value.length === values.length
    ? Option.some(spec.value.map((f, i) => [String((f as ReadonlyArray<unknown>)[0]), values[i]!]))
    : Option.none()
}

const fieldOfRecord = (
  fields: ReadonlyArray<readonly [string, Node.Node]>,
  key: string,
  name: string,
): Node.Node => {
  const found = fields.find(([field]) => field === key)
  if (found === undefined) {
    throw new Error(`[metakit] Transition.${name}: the element has no key field "${key}"`)
  }
  return found[1]
}

/** The appended list and a way to read the appended element's key. */
const appended = (list: Node.Node, element: unknown, name: string) => {
  const given = elementNodes(element)
  if ('whole' in given) {
    const rec = recordFields(given.whole)
    return {
      node: Node.Call({ op: appendOp, args: [list, given.whole] }),
      field: (key: string): Node.Node => {
        if (Node.$is('Path')(given.whole)) {
          return Node.Path({
            segments: [...given.whole.segments, key],
            ast: Option.none(),
            ...(given.whole.bound === undefined ? {} : { bound: given.whole.bound }),
          })
        }
        if (Option.isSome(rec)) return fieldOfRecord(rec.value, key, name)
        throw new Error(
          `[metakit] Transition.${name}: the key of an element is read from a record or a path`,
        )
      },
    }
  }
  if (given.fields.length === 0)
    throw new Error(`[metakit] Transition.${name}: an element has fields`)
  // A field the element's Schema holds as an `Option` takes the value as some, null as none.
  const options = optionFields(list)
  return {
    node: Node.Call({
      op: appendOp,
      args: [
        list,
        Node.Lit({ value: given.fields.map(([field]) => [field, options.has(field)] as const) }),
        ...given.fields.map(([, value]) => value),
      ],
    }),
    field: (key: string): Node.Node => fieldOfRecord(given.fields, key, name),
  }
}

/** The list with `element` at the end. Two appends do not commute: the order shows. */
export const append = <State, Input, E, Supplied = NoSupplied>(
  list: List<State, Input, Supplied, E>,
  element: ElementInput<TransitionEnv<State, Input, Supplied>, NoInfer<E>>,
): WriteEquation<State, Input, ReadonlyArray<E>, Supplied> =>
  write(list, 'append', appended(list.node, element, 'append').node)

/** The list with `element` at the end, unless an element has its key; then the list as it was. */
export const insert = <State, Input, E, K extends keyof E & string, Supplied = NoSupplied>(
  list: List<State, Input, Supplied, E>,
  element: ElementInput<TransitionEnv<State, Input, Supplied>, NoInfer<E>>,
  options?: KeyOption<E, K>,
): WriteEquation<State, Input, ReadonlyArray<E>, Supplied> => {
  const { field, structured } = keyOfList(list.node, options, 'insert')
  const made = appended(list.node, element, 'insert')
  const keyValue = structured === undefined ? made.field(field) : structured.term(made.field)
  const binder = Node.binder()
  const present = rowsOver(anyFold, list.node, {
    where: Node.Call({ op: isOp, args: [boundKey(binder, field, structured), keyValue] }),
    binder,
  })
  // Validate the inserted key even when the list is empty (`any` runs 0 iterations),
  // so an uncomparable key (e.g. holding a NUL) refuses on the first run as on the second.
  const cond = Node.Call({
    op: andOp,
    args: [Node.Call({ op: isOp, args: [keyValue, keyValue] }), present],
  })
  return write(list, 'insert', Node.If({ cond, then: list.node, otherwise: made.node }))
}

/** `not(is(left, right))`, the test a removal keeps an element by: `Transition.wayOf` reads it back. */
const unequal = (left: Node.Node, right: Node.Node): Node.Node =>
  Node.Call({ op: notOp, args: [Node.Call({ op: isOp, args: [left, right] })] })

/** The list without the elements that pass `test`: the term `removeWhere` builds, under `name`. */
const removal = <State, Input, E, Supplied>(
  list: List<State, Input, Supplied, E>,
  name: string,
  test: (each: Each<unknown>) => unknown,
): WriteEquation<State, Input, ReadonlyArray<E>, Supplied> => {
  const binder = Node.binder()
  const passes = bodyOf(elementAst(list.node), test, `Transition.${name}`, binder)
  return write(
    list,
    name,
    rowsOver(keepFold, list.node, {
      where: unequal(passes, Node.Lit({ value: true })),
      binder,
    }),
  )
}

/**
 * The list without the elements whose key is `value`; every one with it, where
 * two share it. A helper: `removeWhere(list, each => Eq.is(key(each), value))`.
 */
export function remove<
  State,
  Input,
  E,
  K extends (keyof E & string) | Selection = never,
  Supplied = NoSupplied,
>(
  list: StatePath<
    TransitionEnv<State, Input, Supplied>,
    ReadonlyArray<E> & { readonly [KeyedBy]?: K }
  >,
  value: DeclaredValue<State, Input, Supplied, E, K>,
): WriteEquation<State, Input, ReadonlyArray<E>, Supplied>
export function remove<State, Input, E, K extends keyof E & string, Supplied = NoSupplied>(
  list: List<State, Input, Supplied, E>,
  value: KeyValue<State, Input, Supplied, E, K>,
  options: KeyOption<E, K>,
): WriteEquation<State, Input, ReadonlyArray<E>, Supplied>
export function remove<State, Input, E, Supplied>(
  list: List<State, Input, Supplied, E>,
  value: unknown,
  options?: AnyKeyOption,
): WriteEquation<State, Input, ReadonlyArray<E>, Supplied> {
  const { field, structured } = keyOfList(list.node, options, 'remove')
  return removal(list, 'remove', each =>
    wrap(
      Node.Call({
        op: isOp,
        args: [
          structured === undefined
            ? eachField(each, field).node
            : structured.term(key => eachField(each, key).node),
          toNode(value as ExprInput<never, unknown>),
        ],
      }),
    ),
  )
}

/** The list without the elements that pass `test`; an element whose test is null stays. */
export const removeWhere = <State, Input, E, Supplied = NoSupplied>(
  list: List<State, Input, Supplied, E>,
  test: Test<State, Input, Supplied, NoInfer<E>>,
): WriteEquation<State, Input, ReadonlyArray<E>, Supplied> =>
  removal(list, 'removeWhere', test as (each: Each<unknown>) => unknown)

/** The entries `set` gives for the element `binder` holds: a field per key, each a body over the element. */
const setOf = (
  list: Node.Node,
  set: (each: Each<unknown>) => Readonly<Record<string, unknown>>,
  name: string,
  binder: Node.Binder,
): ReadonlyArray<readonly [string, Node.Node]> => {
  const entries = within(binder, elementAst(list), name, each =>
    Object.entries(set(each))
      .filter(([, value]) => value !== undefined)
      .map(([field, value]) => [field, checkBody(toNode(unheld(value)), name)] as const),
  )
  if (entries.length === 0) throw new Error(`[metakit] ${name}: a patch sets at least one field`)
  return entries
}

/** Each element whose key is `value` changed by `set`; every one with it, where two share it. */
export function patch<
  State,
  Input,
  E,
  const P extends PatchBound<State, Input, Supplied, E>,
  K extends (keyof E & string) | Selection = never,
  Supplied = NoSupplied,
>(
  list: StatePath<
    TransitionEnv<State, Input, Supplied>,
    ReadonlyArray<E> & { readonly [KeyedBy]?: K }
  >,
  value: DeclaredValue<State, Input, Supplied, E, K>,
  set: PatchOf<E, P>,
): WriteEquation<State, Input, ReadonlyArray<E>, Supplied>
export function patch<
  State,
  Input,
  E,
  K extends keyof E & string,
  const P extends PatchBound<State, Input, Supplied, E>,
  Supplied = NoSupplied,
>(
  list: List<State, Input, Supplied, E>,
  value: KeyValue<State, Input, Supplied, E, K>,
  set: PatchOf<E, P>,
  options: KeyOption<E, K>,
): WriteEquation<State, Input, ReadonlyArray<E>, Supplied>
export function patch<State, Input, E, P extends PatchBound<State, Input, Supplied, E>, Supplied>(
  list: List<State, Input, Supplied, E>,
  value: unknown,
  set: PatchOf<E, P>,
  options?: AnyKeyOption,
): WriteEquation<State, Input, ReadonlyArray<E>, Supplied> {
  const { field, structured } = keyOfList(list.node, options, 'patch')
  const by = toNode(value as ExprInput<never, unknown>)
  const binder = Node.binder()
  const fields = setOf(
    list.node,
    set as (each: Each<unknown>) => Readonly<Record<string, unknown>>,
    'Transition.patch',
    binder,
  )
  return write(
    list,
    'patch',
    rowsOver(patchFold, list.node, {
      where: Node.Call({ op: isOp, args: [boundKey(binder, field, structured), by] }),
      set: fields,
      binder,
    }),
  )
}

/** Each element that passes `test` changed by `set`. */
export const patchWhere = <
  State,
  Input,
  E,
  const P extends PatchBound<State, Input, Supplied, E>,
  Supplied = NoSupplied,
>(
  list: List<State, Input, Supplied, E>,
  test: Test<State, Input, Supplied, NoInfer<E>>,
  set: PatchOf<E, P>,
): WriteEquation<State, Input, ReadonlyArray<E>, Supplied> => {
  const binder = Node.binder()
  const passes = bodyOf(
    elementAst(list.node),
    test as (each: Each<unknown>) => unknown,
    'Transition.patchWhere',
    binder,
  )
  const fields = setOf(
    list.node,
    set as (each: Each<unknown>) => Readonly<Record<string, unknown>>,
    'Transition.patchWhere',
    binder,
  )
  return write(
    list,
    'patchWhere',
    rowsOver(patchFold, list.node, { where: passes, set: fields, binder }),
  )
}

/** A set held as a list of scalars kept in ascending order, with `value` added unless it is there. */
export const include = <State, Input, E extends number | string, Supplied = NoSupplied>(
  list: List<State, Input, Supplied, E>,
  value: ExprInput<TransitionEnv<State, Input, Supplied>, NoInfer<E> | null>,
): WriteEquation<State, Input, ReadonlyArray<E>, Supplied> =>
  write(list, 'include', Node.Call({ op: includeOp, args: [list.node, toNode(value)] }))

/** A set held as a sorted list of scalars, with `value` taken out. */
export const exclude = <State, Input, E extends number | string, Supplied = NoSupplied>(
  list: List<State, Input, Supplied, E>,
  value: ExprInput<TransitionEnv<State, Input, Supplied>, NoInfer<E> | null>,
): WriteEquation<State, Input, ReadonlyArray<E>, Supplied> =>
  write(list, 'exclude', Node.Call({ op: excludeOp, args: [list.node, toNode(value)] }))

/**
 * The list with its element at `index` (counted from 0) replaced by `value`:
 * `Transition.setAt(state.board, input.cell, input.player)`. The step is
 * refused where `index` names no element of the list or is not a safe
 * integer. Its value is `Arr.with(list, index, value)`, which a guard or a
 * rule over the state after the step reads. Commutes with nothing; twice is
 * once.
 */
export const setAt = <
  State,
  Input,
  T extends ReadonlyArray<unknown>,
  I extends ExprInput<TransitionEnv<State, Input, Supplied>, number> & PositionFor<T>,
  Supplied = NoSupplied,
>(
  list: StatePath<TransitionEnv<State, Input, Supplied>, T>,
  index: I,
  value: ExprInput<TransitionEnv<State, Input, Supplied>, NoInferEach<ValueAt<T, I>>>,
): WriteEquation<State, Input, T, Supplied> => ({
  _tag: 'WriteEquation',
  target: targetOf(list, 'setAt'),
  value: wrap(withCall(list.node, index, value, 'Transition.setAt')),
})

/**
 * The list with every element whose key is `value` moved, as one block in
 * their order, to `toIndex` of the list without them (clamped to
 * `[0, length of that list]`). Commutes with nothing; idempotent (a block
 * already at `toIndex`, or no match, keeps the list's identity).
 */
export function move<
  State,
  Input,
  E,
  K extends (keyof E & string) | Selection = never,
  Supplied = NoSupplied,
>(
  list: StatePath<
    TransitionEnv<State, Input, Supplied>,
    ReadonlyArray<E> & { readonly [KeyedBy]?: K }
  >,
  value: DeclaredValue<State, Input, Supplied, E, K>,
  toIndex: ExprInput<TransitionEnv<State, Input, Supplied>, number>,
): WriteEquation<State, Input, ReadonlyArray<E>, Supplied>
export function move<State, Input, E, K extends keyof E & string, Supplied = NoSupplied>(
  list: List<State, Input, Supplied, E>,
  value: KeyValue<State, Input, Supplied, E, K>,
  toIndex: ExprInput<TransitionEnv<State, Input, Supplied>, number>,
  options: KeyOption<E, K>,
): WriteEquation<State, Input, ReadonlyArray<E>, Supplied>
export function move<State, Input, E, Supplied>(
  list: List<State, Input, Supplied, E>,
  value: unknown,
  toIndex: ExprInput<TransitionEnv<State, Input, Supplied>, number>,
  options?: AnyKeyOption,
): WriteEquation<State, Input, ReadonlyArray<E>, Supplied> {
  const { field, structured } = keyOfList(list.node, options, 'move')
  const by = toNode(value as ExprInput<never, unknown>)
  const index = toNode(toIndex)
  return write(
    list,
    'move',
    Node.Call({
      op: moveOp,
      args: [list.node, Node.Lit({ value: structured?.shape ?? field }), by, index],
    }),
  )
}
