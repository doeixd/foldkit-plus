import type { Schema } from 'effect'
import * as Node from './node.js'
import type { ForeignImplementation, ForeignImplementations } from './ops/eval.js'
import type { AnyOperation, Operation } from './operationDefine.js'

/** Argument tuple for `implement`, adding `null` only when `N` is `'own'`. */
export type RunArgs<Args extends ReadonlyArray<Schema.Top>, N extends 'strict' | 'own'> = {
  readonly [K in keyof Args]: Args[K] extends Schema.Top
    ? N extends 'own'
      ? Schema.Schema.Type<Args[K]> | null
      : Schema.Schema.Type<Args[K]>
    : never
}

/** One typed implementation binding an `Operation` to its JavaScript function. */
export interface Implementation<O extends AnyOperation = AnyOperation> {
  readonly op: O
  readonly key: string
  readonly entry: ForeignImplementation
  /** A derived operation's definition-time table, which `implementations` brings along. */
  readonly requires?: ForeignImplementations
}

/**
 * Bind a JavaScript implementation to `op`. Strict operations receive non-null
 * arguments; `nulls: 'own'` operations receive `T | null`. Throw to refuse.
 * For a derived operation, use its own `.implementation`.
 */
export const implement = <
  Id extends string,
  V extends number,
  Args extends ReadonlyArray<Schema.Top>,
  R extends Schema.Top,
  N extends 'strict' | 'own',
  C extends object,
>(
  op: Operation<Id, V, Args, R, N, C> & { readonly implementation?: never },
  run: (...args: RunArgs<Args, N>) => Schema.Schema.Type<R> | null,
): Implementation<Operation<Id, V, Args, R, N, C>> => {
  const key = Node.foreignName(op.descriptor)
  if ('implementation' in op) {
    throw new Error(
      `[metakit] Operation.implement: "${key}" is derived; use the operation's own .implementation.`,
    )
  }
  return {
    op,
    key,
    entry: {
      run: values => run(...(values as unknown as RunArgs<Args, N>)),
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

type BindingKey<Op extends AnyOperation> = Op extends AnyOperation
  ? `${Op['descriptor']['id']}@${Op['descriptor']['version']}`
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
