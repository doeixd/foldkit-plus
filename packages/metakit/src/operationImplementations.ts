import { Option, type Schema, type Types } from 'effect'
import { handArguments } from './handedOver.js'
import * as Node from './node.js'
import type { ForeignImplementation, ForeignImplementations } from './ops/eval.js'
import { genericHead, genericOf, type AnyGenericOperation } from './operationDefine.js'
import type { OperationTypeId, Top as OperationTop } from './operationTop.js'

/** Argument tuple for `implement`, adding `null` only when `N` is `'own'`. */
export type RunArgs<Args extends ReadonlyArray<Schema.Top>, N extends 'strict' | 'own'> = {
  readonly [K in keyof Args]: Args[K] extends Schema.Top
    ? N extends 'own'
      ? Schema.Schema.Type<Args[K]> | null
      : Schema.Schema.Type<Args[K]>
    : never
}

/** What an implementation or a lowering binds: an operation, or a generic one, which binds every instantiation. */
export type Implementable = OperationTop | AnyGenericOperation

/**
 * The record of the operation `O` binds: its own, or that of a generic
 * operation's instantiation at `over`'s constraint. Read without distributing
 * over a union.
 */
type BoundRecord<O extends Implementable> = [O] extends [OperationTop]
  ? O[typeof OperationTypeId]
  : // Naked: TypeScript infers from a generic signature's result only outside a tuple.
    O extends (...schemas: never) => { readonly [OperationTypeId]: infer V }
    ? V
    : never

/** The argument Schemas an implementation or lowering of `O` is typed by. Over a union, any member's. */
export type ArgsOf<O extends Implementable> =
  BoundRecord<O> extends {
    readonly _Args: Types.Covariant<infer Args extends ReadonlyArray<Schema.Top>>
  }
    ? Args
    : never

/** The result Schema an implementation of `O` gives. Over a union, any member's. */
export type ResultOf<O extends Implementable> =
  BoundRecord<O> extends { readonly _R: Types.Covariant<infer R extends Schema.Top> } ? R : never

/** The null rule of `O`. */
export type NullsOf<O extends Implementable> =
  BoundRecord<O> extends { readonly _N: Types.Covariant<infer N extends 'strict' | 'own'> }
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

const sameSchema = (a: Schema.Top, b: Schema.Top): boolean => a === b || a.ast === b.ast

const differenceFromGeneric = (
  generic: AnyGenericOperation,
  op: Node.ForeignOp,
): Option.Option<string> => {
  const of = genericOf(op)
  if (of === generic) return Option.none()
  return Option.some(
    of === undefined
      ? 'it is declared at fixed Schemas, and the binding is for a generic operation'
      : 'it is an instantiation of another generic operation',
  )
}

/**
 * How a call of `op` differs from the operation a binding (an implementation
 * or a lowering) names, or none where it is that operation: an instantiation
 * of the bound generic (binding through an instantiation binds its generic),
 * or a descriptor of the bound one's id, version, null rule and definition
 * over the same Schema values. A Schema rebuilt with equal content is another
 * value, so the binding refuses it: a refusal to re-bind, never a stand-in.
 */
export const differenceFrom = (bound: Implementable, op: Node.ForeignOp): Option.Option<string> => {
  if (!('descriptor' in bound)) return differenceFromGeneric(bound, op)
  const { descriptor } = bound
  if (op === descriptor) return Option.none()
  const generic = genericOf(descriptor)
  if (generic !== undefined) return differenceFromGeneric(generic, op)
  if (op.id !== descriptor.id || op.version !== descriptor.version) {
    return Option.some(`it is ${Node.foreignName(op)}, not ${Node.foreignName(descriptor)}`)
  }
  if (genericOf(op) !== undefined) {
    return Option.some('it is an instantiation of a generic operation')
  }
  if (op.args === undefined || op.result === undefined) {
    return Option.some('it declares no Schemas')
  }
  if (op.args.length !== descriptor.args.length) {
    return Option.some(`it takes ${op.args.length} arguments, not ${descriptor.args.length}`)
  }
  const arg = op.args.findIndex((schema, i) => !sameSchema(schema, descriptor.args[i]!))
  if (arg !== -1) return Option.some(`argument ${arg + 1} is another Schema`)
  if (!sameSchema(op.result, descriptor.result)) return Option.some('its result is another Schema')
  if (op.nulls !== descriptor.nulls) return Option.some('its null rule differs')
  if (op.definition !== descriptor.definition) return Option.some('its definition differs')
  return Option.none()
}

/**
 * How the operation `b` names differs from the one `a` names, or none where
 * one binding of either serves the other's calls.
 */
const bindingDifference = (a: Implementable, b: Implementable): Option.Option<string> => {
  if ('descriptor' in b) return differenceFrom(a, b.descriptor)
  if ('descriptor' in a) return differenceFrom(b, a.descriptor)
  return a === b ? Option.none() : Option.some('they are two generic operations')
}

/**
 * The refusal of a second binding of `key` in one table, naming how the two
 * operations differ where they are two operations of one `id@version`.
 */
export const boundTwice = (
  where: string,
  key: string,
  a: Implementable,
  b: Implementable,
  twice: string,
): Error =>
  new Error(
    Option.match(bindingDifference(a, b), {
      onNone: () => `${where}: "${key}" ${twice}.`,
      onSome: how =>
        `${where}: "${key}" is bound for two operations of one id and version (${how}); an id and version name one operation, so give the other its own id or version.`,
    }),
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
 *
 * The derived refusal is on `O`'s constraint, not the parameter: inferring
 * `O` from `O & {…}` drops the `Operation` alias, so an exported binding's
 * declaration had to spell `[OperationTypeId]`, which it cannot name.
 */
export const implement = <O extends Implementable & { readonly implementation?: never }>(
  op: O,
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
      run: values =>
        handArguments(values, handed => run(...(handed as RunArgs<ArgsOf<O>, NullsOf<O>>))),
      mismatch: call => differenceFrom(op, call),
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

type BindingKey<Op extends Implementable> = Op extends OperationTop
  ? `${Op['descriptor']['id']}@${Op['descriptor']['version']}`
  : Op extends (...schemas: never) => OperationTop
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
    const previous = entries.get(item.key)
    if (previous !== undefined) {
      throw boundTwice(
        '[metakit] Operation.implementations',
        item.key,
        previous.op,
        item.op,
        `is implemented twice in "${name}"; pass one implementation per operation and version`,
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
