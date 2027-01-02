/** Ways of writing a list held in the state. */
import { Option } from 'effect'
import type { HeldIn } from './keyedArray.js'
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
import { toNode, wrap, type ExprInput, type NoInferEach } from './ops/core.js'
import { besidePlace, keyPlace } from './ops/beside.js'
import { isOp } from './ops/eq.js'
import { refuseMadeApart } from './ops/passedOn.js'
import * as Path from './path.js'
import type { StatePath, StoredAt, StoredElement } from './path.js'
import { fieldArgs, insertField, recordFields } from './recordFields.js'
import {
  elementNodes,
  fieldNodes,
  type ElementInput,
  type FieldInput,
} from './transitionElement.js'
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
const eachField = (each: Each<Readonly<Record<string, unknown>>>, key: string): Path.AnyPath =>
  Path.at(each, key)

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

/** The key a write finds elements by, written whole as the elements declare it. */
const keyGiven = (
  list: Node.Node,
  key: { readonly field: string; readonly structured: StructuredKey | undefined },
  value: unknown,
  name: string,
): Node.Node =>
  besidePlace(
    keyPlace(elementAst(list), key.structured?.shape ?? key.field),
    // cast: the public overloads type it by the key
    value as ExprInput<never, unknown>,
    `Transition.${name}`,
  )

/** The path of the key field of the element `binder` holds. */
const keyOf = (binder: Node.Binder, key: string): Node.Node =>
  Node.Path({ segments: [key], ast: Option.none(), bound: binder })

const boundKey = (
  binder: Node.Binder,
  field: string,
  structured: StructuredKey | undefined,
): Node.Node =>
  structured === undefined ? keyOf(binder, field) : structured.term(key => keyOf(binder, key))

const fieldOfRecord = (
  fields: ReadonlyArray<readonly [string, Node.Node]>,
  key: string,
  name: string,
): Node.Node => {
  const found = fields.find(([field]) => field === key)
  // A record written whole lists each declared field, null where it was left out.
  if (found === undefined || (Node.$is('Lit')(found[1]) && found[1].value === null)) {
    throw new Error(`[metakit] Transition.${name}: the element has no key field "${key}"`)
  }
  return found[1]
}

/** The appended list and a way to read the appended element's key. */
const appended = (list: Node.Node, element: unknown, name: string) => {
  const given = elementNodes(elementAst(list), element, `Transition.${name}`)
  if ('whole' in given) {
    const rec = recordFields(given.whole)
    return {
      node: Node.Call({ op: appendOp, args: [list, given.whole] }),
      field: (key: string): Node.Node => {
        if (Node.$is('Path')(given.whole)) {
          return insertField(given.whole, key)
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
  return {
    node: Node.Call({
      op: appendOp,
      args: [list, ...fieldArgs(given.fields, given.leftOut)],
    }),
    field: (key: string): Node.Node => fieldOfRecord(given.fields, key, name),
  }
}

/** The list with `element` at the end. Two appends do not commute: the order shows. */
export const append = <State, Input, E, Supplied = NoSupplied, S = unknown>(
  list: List<State, Input, Supplied, E> & StoredAt<S>,
  element:
    | ElementInput<TransitionEnv<State, Input, Supplied>, NoInfer<E>>
    | StoredElement<NoInfer<S>>,
): WriteEquation<State, Input, ReadonlyArray<E>, Supplied> =>
  write(list, 'append', appended(Path.nodeOf(list), element, 'append').node)

/** The list with `element` at the end, unless an element has its key; then the list as it was. */
export const insert = <
  State,
  Input,
  E,
  K extends keyof E & string,
  Supplied = NoSupplied,
  S = unknown,
>(
  list: List<State, Input, Supplied, E> & StoredAt<S>,
  element:
    | ElementInput<TransitionEnv<State, Input, Supplied>, NoInfer<E>>
    | StoredElement<NoInfer<S>>,
  options?: KeyOption<E, K>,
): WriteEquation<State, Input, ReadonlyArray<E>, Supplied> => {
  const listNode = Path.nodeOf(list)
  const { field, structured } = keyOfList(listNode, options, 'insert')
  const made = appended(listNode, element, 'insert')
  const keyValue = structured === undefined ? made.field(field) : structured.term(made.field)
  const binder = Node.binder()
  const present = rowsOver(anyFold, listNode, {
    where: Node.Call({ op: isOp, args: [boundKey(binder, field, structured), keyValue] }),
    binder,
  })
  // Validate the inserted key even when the list is empty (`any` runs 0 iterations),
  // so an uncomparable key (e.g. holding a NUL) refuses on the first run as on the second.
  const cond = Node.Call({
    op: andOp,
    args: [Node.Call({ op: isOp, args: [keyValue, keyValue] }), present],
  })
  return write(list, 'insert', Node.If({ cond, then: listNode, otherwise: made.node }))
}

/** `not(is(left, right))`, the test a removal keeps an element by: `Transition.wayOf` reads it back. */
const unequal = (left: Node.Node, right: Node.Node): Node.Node =>
  Node.Call({ op: notOp, args: [Node.Call({ op: isOp, args: [left, right] })] })

/** The list without the elements that pass `test`: the term `removeWhere` builds, under `name`. */
const removal = <State, Input, E, Supplied>(
  list: List<State, Input, Supplied, E>,
  name: string,
  test: (each: Each<Readonly<Record<string, unknown>>>) => unknown,
): WriteEquation<State, Input, ReadonlyArray<E>, Supplied> => {
  const listNode = Path.nodeOf(list)
  const binder = Node.binder()
  const passes = bodyOf(elementAst(listNode), test, `Transition.${name}`, binder)
  return write(
    list,
    name,
    rowsOver(keepFold, listNode, {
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
  const listNode = Path.nodeOf(list)
  const { field, structured } = keyOfList(listNode, options, 'remove')
  const by = keyGiven(listNode, { field, structured }, value, 'remove')
  return removal(list, 'remove', each =>
    wrap(
      Node.Call({
        op: isOp,
        args: [
          structured === undefined
            ? Path.nodeOf(eachField(each, field))
            : structured.term(key => Path.nodeOf(eachField(each, key))),
          by,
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
  removal(list, 'removeWhere', test as (each: Each<Readonly<Record<string, unknown>>>) => unknown)

/** The entries `set` gives for the element `binder` holds: a field per key, each a body over the element. */
const setOf = (
  list: Node.Node,
  set: (each: Each<unknown>) => Readonly<Record<string, unknown>>,
  name: string,
  binder: Node.Binder,
): ReadonlyArray<readonly [string, Node.Node]> => {
  const entries = within(binder, elementAst(list), name, each =>
    fieldNodes(
      elementAst(list),
      Object.entries(set(each)).filter(([, value]) => value !== undefined),
      name,
    ).map(([field, value]) => [field, checkBody(value, name)] as const),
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
  const listNode = Path.nodeOf(list)
  const { field, structured } = keyOfList(listNode, options, 'patch')
  const by = keyGiven(listNode, { field, structured }, value, 'patch')
  const binder = Node.binder()
  const fields = setOf(
    listNode,
    set as (each: Each<unknown>) => Readonly<Record<string, unknown>>,
    'Transition.patch',
    binder,
  )
  return write(
    list,
    'patch',
    rowsOver(patchFold, listNode, {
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
  const listNode = Path.nodeOf(list)
  const binder = Node.binder()
  const passes = bodyOf(
    elementAst(listNode),
    test as (each: Each<unknown>) => unknown,
    'Transition.patchWhere',
    binder,
  )
  const fields = setOf(
    listNode,
    set as (each: Each<unknown>) => Readonly<Record<string, unknown>>,
    'Transition.patchWhere',
    binder,
  )
  return write(
    list,
    'patchWhere',
    rowsOver(patchFold, listNode, { where: passes, set: fields, binder }),
  )
}

/** A set held as a list of scalars kept in ascending order, with `value` added unless it is there. */
export const include = <State, Input, E extends number | string, Supplied = NoSupplied>(
  list: List<State, Input, Supplied, E>,
  value: ExprInput<TransitionEnv<State, Input, Supplied>, NoInfer<E> | null>,
): WriteEquation<State, Input, ReadonlyArray<E>, Supplied> =>
  write(list, 'include', Node.Call({ op: includeOp, args: [Path.nodeOf(list), toNode(value)] }))

/** A set held as a sorted list of scalars, with `value` taken out. */
export const exclude = <State, Input, E extends number | string, Supplied = NoSupplied>(
  list: List<State, Input, Supplied, E>,
  value: ExprInput<TransitionEnv<State, Input, Supplied>, NoInfer<E> | null>,
): WriteEquation<State, Input, ReadonlyArray<E>, Supplied> =>
  write(list, 'exclude', Node.Call({ op: excludeOp, args: [Path.nodeOf(list), toNode(value)] }))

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
  S = unknown,
>(
  list: StatePath<TransitionEnv<State, Input, Supplied>, T> & StoredAt<S>,
  index: I,
  value:
    | ExprInput<TransitionEnv<State, Input, Supplied>, NoInferEach<ValueAt<T, I>>>
    | HeldIn<NoInferEach<ValueAt<T, I>>>
    | StoredElement<NoInfer<S>, I>,
): WriteEquation<State, Input, T, Supplied> => {
  const target = targetOf(list, 'setAt')
  const listNode = Path.nodeOf(list)
  const node = withCall(listNode, index, value, 'Transition.setAt')
  if (Option.isSome(listNode.ast))
    refuseMadeApart(listNode.ast.value, node, undefined, 'Transition.setAt')
  return { _tag: 'WriteEquation', target, value: wrap(node) }
}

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
  const listNode = Path.nodeOf(list)
  const { field, structured } = keyOfList(listNode, options, 'move')
  const by = keyGiven(listNode, { field, structured }, value, 'move')
  const index = toNode(toIndex)
  return write(
    list,
    'move',
    Node.Call({
      op: moveOp,
      args: [listNode, Node.Lit({ value: structured?.shape ?? field }), by, index],
    }),
  )
}
