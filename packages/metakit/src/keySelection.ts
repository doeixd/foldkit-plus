import type { Option, SchemaAST } from 'effect'
import type { Pin } from './keyedPin.js'
import { add, descriptorOf, facts, freeze, hasOwn, marks, ownKeys, scratch } from './platform.js'
import type { Binder, Node } from './node.js'
import type { Read } from './path.js'
import type { HeldList } from './pathStore.js'
import type { ObservedWrite } from './transitionObserve.js'

declare const FieldType: unique symbol

/** A field reference supplied to a `Key.by` selector. */
export interface SelectedField<Name extends string, Value> {
  readonly [FieldType]: readonly [Name, Value]
}

export type SelectableFields<Row> = {
  readonly [Name in keyof Row & string]: SelectedField<Name, Read<Row[Name]>>
}

type AnyField = SelectedField<string, unknown>
export type Selection = AnyField | ReadonlyArray<AnyField> | Readonly<Record<string, AnyField>>

/** The selected fields, in the order the author declares them. */
export type SelectorShape =
  | { readonly field: string }
  | { readonly tuple: ReadonlyArray<string> }
  | { readonly struct: ReadonlyArray<readonly [name: string, field: string]> }

/**
 * What `Arr.keyed` made a declaration with, found by the declaration's parser
 * (its `run`, which every copy of the node keeps and no annotation can
 * claim): the key it reads, and the rows a list holds that an earlier one did
 * not (`keyedList.ts`), where both are lists it vouches for. The `Written`
 * stage reads it to check a keyed list by the rows a step added or changed.
 */
export interface KeyedDeclared {
  readonly field: string
  readonly structured: unknown
  readonly rowsSince: (list: unknown, earlier: unknown) => Option.Option<ReadonlyArray<unknown>>
}

export const keyedDeclarations = /* @__PURE__ */ facts<
  SchemaAST.Declaration['run'],
  KeyedDeclared
>() // state: one entry per declaration `Arr.keyed` makes, fixed when it is made; it dies with the declaration

/**
 * `key` frozen with every object and function it holds: each keyed list
 * carries its structured key, so a holder of the list could otherwise change
 * how the table module and the checks read its keys.
 */
export const sealedKey = (key: StructuredKey): StructuredKey => {
  const open = scratch<unknown>()
  add(open, key)
  const seen = marks()
  for (let at = 0; at < open.length; at++) {
    const value = open[at]
    if ((typeof value !== 'object' && typeof value !== 'function') || value === null) continue
    if (seen.has(value)) continue
    seen.add(value)
    freeze(value)
    const names = ownKeys(value)
    for (let each = 0; each < names.length; each++) {
      const descriptor = descriptorOf(value, names[each]!)
      if (descriptor !== undefined && hasOwn(descriptor, 'value')) add(open, descriptor.value)
    }
  }
  return key
}

/** The declaration's reading of the key, carried with every table it builds. */
export interface StructuredKey {
  readonly id: string
  readonly shape: SelectorShape
  readonly fields: ReadonlyArray<string>
  readonly read: (row: unknown) => unknown
  readonly rowKey: (row: unknown) => unknown
  readonly unchanged: (before: unknown, after: unknown) => boolean
  readonly encode: (value: unknown) => string | undefined
  /** The key whose one text `encode` wrote, or `undefined` for a text it would not write. */
  readonly decode: (text: unknown) => unknown
  /** `Key.order` of two keys `read` returns: never their encoded text, whose order is not the parts'. */
  readonly order: (a: unknown, b: unknown) => number
  readonly term: (field: (name: string) => Node) => Node
  readonly parts: (value: Node) => ReadonlyArray<readonly [string, Node]> | undefined
  readonly pin: (
    test: Node,
    bound: Binder,
    cannotRefuse: (node: Node) => boolean,
  ) => Omit<Pin, 'negated'> | undefined
  readonly observe: (
    path: ReadonlyArray<string>,
    node: Node,
    prior: HeldList,
    next: HeldList,
    valueOf: (node: Node) => unknown,
  ) => ReadonlyArray<ObservedWrite> | undefined
  readonly replay: (
    list: HeldList,
    write: Extract<ObservedWrite, { readonly kind: 'keyed-remove' | 'keyed-insert' }>,
  ) => unknown
}

declare const SelectionType: unique symbol

/** A structured selector made by `Key.by`. */
export interface KeySelector<in Each, out Chosen extends Selection> {
  readonly [SelectionType]?: (each: Each) => Chosen
  readonly 'Key.by': (row: SchemaAST.AST) => StructuredKey
}

type FieldValue<F> = F extends SelectedField<string, infer V> ? V : never

export type SelectedKey<Chosen> = Chosen extends AnyField
  ? FieldValue<Chosen>
  : { readonly [K in keyof Chosen]: FieldValue<Chosen[K]> }
