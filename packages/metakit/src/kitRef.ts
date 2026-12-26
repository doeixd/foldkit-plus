/**
 * Typed references (`Kit.refs`, `Kit.resolve`, `Kit.has`, `Kit.isRef`,
 * `Kit.table`, `Kit.lookup`): turn a record of definitions into frozen handles
 * carrying their owner, key name, definition, and canonical `AddressText`
 * (`PrimaryKey`).
 *
 * A `Ref` and an `Address` (`@doeixd/metakit/address`) are one idea:
 * `PrimaryKey.value(ref)` is `["owner","name"]`, byte-identical to
 * `Address.text(Address.make(Address.define(owner, name)))`.
 */
import { Equal, Hash, Inspectable, Pipeable, PrimaryKey } from 'effect'
import type { AddressText } from './address.js'
import { authentic, isAuthentic, made } from './made.js'

export const RefTypeId: unique symbol = Symbol('metakit/kit/Ref')
const RefToken: unique symbol = Symbol('metakit/kit/Ref.token')
const RefTableTypeId: unique symbol = Symbol('metakit/kit/RefTable')
const RefTableMap: unique symbol = Symbol('metakit/kit/RefTable.map')

const RESERVED_REF_NAMES = new Set(['__proto__', 'constructor', 'prototype', 'then'])

type ReservedRefName = '__proto__' | 'constructor' | 'prototype' | 'then'

type ValidRefDefs<Defs> = string extends keyof Defs
  ? unknown
  : {
      readonly [K in keyof Defs & ReservedRefName]: {
        readonly 'Kit.refs: reserved property name': K
      }
    }

/**
 * A typed handle naming one definition `Name` inside `Owner`.
 * Implements Effect's `Equal`, `Hash`, `PrimaryKey`, `Inspectable`, and `Pipeable`.
 * `Equal` compares by owning collection identity and name; `PrimaryKey` returns
 * the canonical `["owner","name"]` `AddressText`.
 */
export interface Ref<Owner extends string, Name extends string, out Def = unknown>
  extends Equal.Equal, PrimaryKey.PrimaryKey, Inspectable.Inspectable, Pipeable.Pipeable {
  readonly [RefTypeId]: {
    readonly owner: Owner
    readonly name: Name
    readonly def: () => Def
  }
  readonly owner: Owner
  readonly name: Name
  readonly def: Def
  /** Canonical `["owner","name"]` address text, matching `Address.text(Address.make(Address.define(owner, name)))`. */
  readonly address: AddressText
}

/** Any `Ref`, regardless of owner, name or definition type. */
export type AnyRef = Ref<string, string, unknown>

/** A record of typed `Ref` handles returned by `Kit.refs(owner, defs)`. */
export type Refs<Owner extends string, Defs extends Readonly<Record<string, unknown>>> = {
  readonly [K in keyof Defs & string]: Ref<Owner, K, Defs[K]>
}

/** Any record of `Ref` handles. */
export type AnyRefs = Readonly<Record<string, AnyRef>>

/** The union of all `Ref` handles in a `Refs` collection. */
export type RefOf<R extends AnyRefs> = R[keyof R & string]

/** The owner literal type of a `Ref` or `Refs` collection. */
export type RefOwner<R> =
  R extends Ref<infer O, string, unknown>
    ? O
    : R extends Readonly<Record<string, Ref<infer O, string, unknown>>>
      ? O
      : never

/** The key literal type of a `Ref`, or the union of keys of a `Refs` collection. */
export type RefName<R> =
  R extends Ref<string, infer N, unknown> ? N : R extends AnyRefs ? keyof R & string : never

/** The definition type carried by a `Ref`. */
export type RefDef<R> = R extends Ref<string, string, infer D> ? D : never

interface RefInternal extends AnyRef {
  readonly [RefToken]: symbol
}

const refProto = /*#__PURE__*/ (() => ({
  pipe(this: unknown) {
    return Pipeable.pipeArguments(this, arguments)
  },
  [Equal.symbol](this: RefInternal, that: unknown): boolean {
    return (
      isRef(this) &&
      isRef(that) &&
      this[RefToken] === (that as RefInternal)[RefToken] &&
      this.name === that.name
    )
  },
  [Hash.symbol](this: RefInternal): number {
    return Hash.string(this.address)
  },
  [PrimaryKey.symbol](this: RefInternal): string {
    return this.address
  },
  toJSON(this: RefInternal) {
    return [this.owner, this.name]
  },
  toString(this: RefInternal) {
    return `Ref(${this.owner}.${this.name})`
  },
  [Inspectable.NodeInspectSymbol](this: RefInternal) {
    return `Ref(${this.owner}.${this.name})`
  },
}))()

/** True when `value` is a `Ref` that `Kit.refs` of this copy of MetaKit made, not a copy of one. */
export const isRef = (value: unknown): value is AnyRef => isAuthentic('ref', value)

const addressTextOf = (owner: string, name: string): AddressText =>
  // cast: canonical JSON of `[owner, name]` is byte-identical to `Address.text(Address.make(Address.define(owner, name)))`.
  JSON.stringify([owner, name]) as AddressText

const makeRef = <Owner extends string, Name extends string, Def>(
  token: symbol,
  owner: Owner,
  name: Name,
  def: Def,
): Ref<Owner, Name, Def> => {
  const ref = Object.create(refProto) as Ref<Owner, Name, Def>
  Object.defineProperty(ref, RefToken, {
    value: token,
    enumerable: false,
    writable: false,
    configurable: false,
  })
  return made(
    'ref',
    Object.assign(ref, {
      // cast: phantom brand present only in the type.
      [RefTypeId]: undefined as never,
      owner,
      name,
      def,
      address: addressTextOf(owner, name),
    }),
  )
}

/**
 * Turn a record of definitions into frozen typed `Ref` handles under `owner`.
 * Each handle carries its literal `owner`, literal `name`, `def`, and canonical
 * `AddressText` (`PrimaryKey`). Throws on an empty `owner` or a reserved key
 * (`__proto__`, `constructor`, `prototype`, `then`).
 */
export const refs = <
  const Owner extends string,
  const Defs extends Readonly<Record<string, unknown>>,
>(
  owner: Owner,
  definitions: Defs & ValidRefDefs<Defs>,
): Refs<Owner, Defs> => {
  if (owner.trim().length === 0) {
    throw new Error('[metakit/kit] refs: owner must be a non-empty string')
  }
  const token = Symbol(owner)
  const out = Object.create(null) as Record<string, AnyRef>
  for (const name of Object.keys(definitions)) {
    if (RESERVED_REF_NAMES.has(name)) {
      throw new Error(`[metakit/kit] refs("${owner}"): reserved property name "${name}"`)
    }
    Object.defineProperty(out, name, {
      value: makeRef(token, owner, name, definitions[name]),
      enumerable: true,
      writable: false,
      configurable: false,
    })
  }
  return Object.freeze(out) as Refs<Owner, Defs>
}

/** True when `ref` belongs to `collection` by identity (never satisfied by a ref from another `Kit.refs` call). */
export const has = <R extends AnyRefs>(collection: R, ref: unknown): ref is RefOf<R> =>
  isRef(ref) && Object.hasOwn(collection, ref.name) && collection[ref.name] === ref

const notMember = (who: string, ref: unknown): Error =>
  new Error(
    `[metakit/kit] ${who}: the ref "${isRef(ref) ? `${ref.owner}.${ref.name}` : String(ref)}" is not a member of this definition; take it from the one you pass`,
  )

/**
 * Verify by identity that `ref` belongs to `collection` and return it narrowed.
 * Throws loudly for a ref from another collection or a forged object.
 */
export const resolve = <
  Owner extends string,
  Defs extends Readonly<Record<string, unknown>>,
  K extends keyof Defs & string,
  T extends Ref<NoInfer<Owner>, K, unknown>,
>(
  collection: Refs<Owner, Defs>,
  ref: T,
  who = 'Kit.resolve',
): T => {
  if (!has(collection, ref)) throw notMember(who, ref)
  return ref
}

type MissingRefKeys<
  R extends AnyRefs,
  Entries extends ReadonlyArray<readonly [AnyRef, unknown]>,
> = Exclude<keyof R & string, Entries[number][0]['name']>

type TableValues<R extends AnyRefs, Entries extends ReadonlyArray<readonly [AnyRef, unknown]>> = {
  readonly [K in keyof R & string]: Extract<
    Entries[number],
    readonly [Ref<string, K, unknown>, unknown]
  >[1]
}

/** An exhaustive, immutable association table keyed by every `Ref` of `R`. */
export interface RefTable<
  R extends AnyRefs,
  Values extends Readonly<Record<keyof R & string, unknown>>,
> {
  readonly [RefTableTypeId]: {
    readonly refs: R
    readonly values: Values
  }
  readonly refs: R
  readonly entries: ReadonlyArray<readonly [RefOf<R>, Values[keyof R & string]]>
}

interface RefTableInternal<
  R extends AnyRefs,
  Values extends Readonly<Record<keyof R & string, unknown>>,
> extends RefTable<R, Values> {
  readonly [RefTableMap]: ReadonlyMap<AnyRef, unknown>
}

/**
 * Build an exhaustive lookup table keyed by the `Ref` values of `collection`
 * as a list of `[ref, value]` pairs, never raw string keys.
 * Refuses missing refs, duplicate refs, and refs from another collection at both
 * compile time and runtime.
 */
export const table = <
  R extends AnyRefs,
  const Entries extends ReadonlyArray<readonly [RefOf<NoInfer<R>>, unknown]>,
>(
  collection: R,
  entries: Entries &
    ([MissingRefKeys<NoInfer<R>, Entries>] extends [never]
      ? unknown
      : { readonly 'Kit.table: missing entries for': MissingRefKeys<NoInfer<R>, Entries> }),
): RefTable<R, TableValues<R, Entries>> => {
  const byRef = new Map<AnyRef, unknown>()
  const frozenEntries: Array<readonly [RefOf<R>, unknown]> = []
  for (const [ref, value] of entries) {
    const verified = resolve(collection, ref, 'Kit.table')
    if (byRef.has(verified)) {
      throw new Error(
        `[metakit/kit] Kit.table: duplicate entry for "${verified.owner}.${verified.name}"`,
      )
    }
    byRef.set(verified, value)
    frozenEntries.push(Object.freeze([verified, value] as const))
  }
  const missing = Object.keys(collection).filter(key => !byRef.has(collection[key]!))
  if (missing.length > 0) {
    throw new Error(
      `[metakit/kit] Kit.table: missing entries for ${missing.map(key => `"${key}"`).join(', ')}`,
    )
  }
  const out = {
    // cast: phantom brand present only in the type.
    [RefTableTypeId]: undefined as never,
    refs: collection,
    entries: Object.freeze(frozenEntries) as ReadonlyArray<
      readonly [RefOf<R>, TableValues<R, Entries>[keyof R & string]]
    >,
  }
  Object.defineProperty(out, RefTableMap, {
    value: byRef,
    enumerable: false,
    writable: false,
    configurable: false,
  })
  return made('ref-table', out) as RefTable<R, TableValues<R, Entries>>
}

/** Look up `ref` in an exhaustive `RefTable`, verifying identity and narrowing the return type to `ref`'s entry. */
export const lookup = <
  R extends AnyRefs,
  Values extends Readonly<Record<keyof R & string, unknown>>,
  T extends RefOf<NoInfer<R>>,
>(
  refTable: RefTable<R, Values>,
  ref: T,
): Values[T['name']] => {
  const held = authentic(
    'ref-table',
    refTable as RefTableInternal<R, Values>,
    '[metakit/kit] Kit.lookup: the table is not one Kit.table of this copy of MetaKit made; give the very value it returned',
  )[RefTableMap]
  // The table's own references: the collection it was made over may be a record that changed.
  if (!held.has(ref)) throw notMember('Kit.lookup', ref)
  return held.get(ref) as Values[T['name']]
}
