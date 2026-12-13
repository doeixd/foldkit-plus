import type { Schema } from 'effect'
import * as Node from './node.js'
import type { ForeignImplementation, ForeignImplementations } from './ops/eval.js'
import {
  genericHead,
  genericOf,
  type AnyGenericOperation,
  type AnyOperation,
  type Operation,
} from './operationDefine.js'

/** Argument tuple for `implement`, adding `null` only when `N` is `'own'`. */
export type RunArgs<Args extends ReadonlyArray<Schema.Top>, N extends 'strict' | 'own'> = {
  readonly [K in keyof Args]: Args[K] extends Schema.Top
    ? N extends 'own'
      ? Schema.Schema.Type<Args[K]> | null
      : Schema.Schema.Type<Args[K]>
    : never
}

/** What an implementation or a lowering binds: an operation, or a generic one, which binds every instantiation. */
export type Implementable = AnyOperation | AnyGenericOperation

/** The operation `O` binds: itself, or a generic operation's instantiation at `over`'s constraint. */
type Bound<O extends Implementable> = O extends AnyOperation
  ? O
  : O extends (...schemas: never) => infer At
    ? At
    : never

/** The argument Schemas an implementation or lowering of `O` is typed by. */
export type ArgsOf<O extends Implementable> =
  Bound<O> extends Operation<
    infer _Id,
    infer _V,
    infer Args extends ReadonlyArray<Schema.Top>,
    infer _R,
    infer _N,
    infer _C
  >
    ? Args
    : never

/** The result Schema an implementation of `O` gives. */
export type ResultOf<O extends Implementable> =
  Bound<O> extends Operation<
    infer _Id,
    infer _V,
    infer _Args,
    infer R extends Schema.Top,
    infer _N,
    infer _C
  >
    ? R
    : never

/** The null rule of `O`. */
export type NullsOf<O extends Implementable> =
  Bound<O> extends Operation<
    infer _Id,
    infer _V,
    infer _Args,
    infer _R,
    infer N extends 'strict' | 'own',
    infer _C
  >
    ? N
    : never

/** One typed implementation binding an `Operation` (or every instantiation of a generic one) to its JavaScript function. */
export interface Implementation<O extends Implementable = Implementable> {
  readonly op: O
  readonly key: string
  readonly entry: ForeignImplementation
  /** A derived operation's definition-time table, which `implementations` brings along. */
  readonly requires?: ForeignImplementations
}

/**
 * `op` as a table names it: an operation by its descriptor, a generic one by
 * the id and version every instantiation shares. A function `define` did not
 * make is refused, naming `caller`.
 */
export const namedBy = (op: Identified, caller: string): Node.ForeignOperation => {
  if ('descriptor' in op) return op
  const head = genericHead(op)
  if (head === undefined) {
    throw new Error(
      `[metakit] ${caller}: the function given is neither an operation nor a generic operation made by Operation.define.`,
    )
  }
  return { descriptor: head }
}

/**
 * What a table of implementation identities names (`foreignIdentities`,
 * `loweringIdentities`): an operation, or a generic operation, whose one
 * implementation serves every instantiation.
 */
export type Identified = Node.ForeignOperation | AnyGenericOperation

/**
 * The entries of `[operation, identity]` pairs by `id@version`. An
 * instantiation of a generic operation is refused, naming `table`: the
 * identity is its generic's, which every instantiation shares.
 */
export const identityTable = <V>(
  pairs: ReadonlyArray<readonly [Identified, V]>,
  table: string,
): ReadonlyMap<string, V> =>
  Node.foreignTable(
    pairs.map(([op, value]) => {
      if ('descriptor' in op && genericOf(op.descriptor) !== undefined) {
        throw new Error(
          `[metakit] ${table}: ${Node.foreignName(op.descriptor)} is given as one instantiation; give the generic operation, whose implementation serves every instantiation.`,
        )
      }
      return [namedBy(op, table), value] as const
    }),
    table,
  )

/** The `id@version` an operation or a generic operation is bound under (`namedBy`). */
export const bindingKey = (op: Implementable, caller: string): string =>
  Node.foreignName(namedBy(op, caller).descriptor)

/**
 * Bind a JavaScript implementation to `op`. Strict operations receive non-null
 * arguments; `nulls: 'own'` operations receive `T | null`. Throw to refuse.
 * For a derived operation, use its own `.implementation`. Given a generic
 * operation, it binds every instantiation, typed at `over`'s constraint, and
 * each instantiation checks its own Schemas around the call.
 */
export const implement = <O extends Implementable>(
  op: O & { readonly implementation?: never },
  run: (...args: RunArgs<ArgsOf<O>, NullsOf<O>>) => Schema.Schema.Type<ResultOf<O>> | null,
): Implementation<O> => {
  const key = bindingKey(op, 'Operation.implement')
  if ('implementation' in op) {
    throw new Error(
      `[metakit] Operation.implement: "${key}" is derived; use the operation's own .implementation.`,
    )
  }
  return {
    op,
    key,
    entry: {
      // cast: an instantiation checks each argument against its Schema before it runs (`applyForeign`).
      run: values => run(...(values as RunArgs<ArgsOf<O>, NullsOf<O>>)),
    },
  }
}

/** Metadata symbol carried on a table built by `implementations`. */
export const IMPLEMENTATIONS_META = Symbol.for('metakit/operation/implementations') // Either copy can read the metadata on the table it was given. The slot is write-once per table and duplicate id@version bindings throw.

export interface ImplementationsMeta {
  readonly name: string
  readonly entries: ReadonlyMap<string, Implementation>
}

/** A named table of custom operation implementations with explicitly bound keys `K`. */
export type OperationImplementations<K extends string = string> = ForeignImplementations &
  Readonly<Record<K, ForeignImplementation>> & {
    readonly [IMPLEMENTATIONS_META]: ImplementationsMeta
  }

type BindingKey<Op extends Implementable> = Op extends AnyOperation
  ? `${Op['descriptor']['id']}@${Op['descriptor']['version']}`
  : Op extends (...schemas: never) => AnyOperation
    ? `${ReturnType<Op>['descriptor']['id']}@${ReturnType<Op>['descriptor']['version']}`
    : never

/**
 * Collect implementations under a `name` (used in reports and obligation names).
 * Refuses two implementations for the same `id@version`. A derived operation's
 * implementation brings along the implementations it was defined with, each
 * under its own key unless the list gives that key, so an interpreter
 * allowlist governs them like any other.
 */
export const implementations = <const List extends ReadonlyArray<Implementation>>(
  name: string,
  ...list: List
): OperationImplementations<BindingKey<List[number]['op']>> => {
  const table: Record<string, ForeignImplementation> = {}
  const entries = new Map<string, Implementation>()
  for (const item of list) {
    if (entries.has(item.key)) {
      throw new Error(
        `[metakit] Operation.implementations: "${item.key}" is implemented twice in "${name}"; pass one implementation per operation and version.`,
      )
    }
    entries.set(item.key, item)
    table[item.key] = item.entry
  }
  // A definition-time table built with `implementations` already holds what
  // its own derived operations brought, so one level reaches every depth.
  const given = new Set(entries.keys())
  for (const item of list) {
    if (item.requires === undefined) continue
    const requiredMeta: ImplementationsMeta | undefined = Object.hasOwn(
      item.requires,
      IMPLEMENTATIONS_META,
    )
      ? (item.requires as OperationImplementations)[IMPLEMENTATIONS_META]
      : undefined
    for (const [key, entry] of Object.entries(item.requires)) {
      if (given.has(key)) continue
      const brought = table[key]
      if (brought !== undefined && brought !== entry) {
        throw new Error(
          `[metakit] Operation.implementations: derived operations in "${name}" were defined with two implementations of "${key}"; pass the one to use in the list.`,
        )
      }
      table[key] = entry
      const implementation = requiredMeta?.entries.get(key)
      if (implementation !== undefined) entries.set(key, implementation)
    }
  }
  Object.defineProperty(table, IMPLEMENTATIONS_META, {
    value: { name, entries } satisfies ImplementationsMeta,
    enumerable: false,
    writable: false,
  })
  return table as OperationImplementations<BindingKey<List[number]['op']>>
}

/** Read the name and entries from an `OperationImplementations` table. */
export const implementationsMeta = (table: OperationImplementations): ImplementationsMeta =>
  table[IMPLEMENTATIONS_META]
