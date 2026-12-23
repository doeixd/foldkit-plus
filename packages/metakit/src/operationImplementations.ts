import { Option, type Schema, type Types } from 'effect'
import { handArguments } from './handedOver.js'
import * as Node from './node.js'
import { implementationsMeta, overridden, restricted, tableOf } from './implementationTableMake.js'
import { made, madeAs } from './made.js'
import { implementationOf } from './ops/foreignCall.js'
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
  readonly entry: Node.ForeignImplementation
  /** A derived operation's definition-time table, which `implementations` brings along. */
  readonly requires?: Node.ForeignImplementations
}

/** `implementation`, frozen and recorded as one this copy made: what `implementations` takes. */
export const bindingOf = <O extends Implementable>(
  implementation: Implementation<O>,
): Implementation<O> => made('binding', Object.freeze(implementation))

/**
 * `op` as a table names it: an operation by its descriptor, a generic one by
 * the id and version every instantiation shares. A function `define` did not
 * make is refused, naming `caller`.
 */
export const namedBy = (op: Identified, caller: string): Node.ForeignOperation => {
  if ('descriptor' in op) {
    if (madeAs(op.descriptor) !== 'op') {
      throw Node.unmadePart(caller, `the operation "${Node.foreignName(op.descriptor)}"`)
    }
    return op
  }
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
  return bindingOf({
    op,
    key,
    entry: implementationOf(
      // cast: an instantiation checks each argument against its Schema before it runs (`applyForeign`).
      values => handArguments(values, handed => run(...(handed as RunArgs<ArgsOf<O>, NullsOf<O>>))),
      call => differenceFrom(op, call),
    ),
  })
}

/** A table of custom operation implementations that is known to hold the keys `K`. */
export type OperationImplementations<K extends string = string> = Node.ForeignImplementations &
  Readonly<Record<K, Node.ForeignImplementation>>

type BindingKey<Op extends Implementable> = Op extends OperationTop
  ? `${Op['descriptor']['id']}@${Op['descriptor']['version']}`
  : Op extends (...schemas: never) => OperationTop
    ? `${ReturnType<Op>['descriptor']['id']}@${ReturnType<Op>['descriptor']['version']}`
    : never

/** The keys a table's type names one by one. */
type KnownKeys<Table> = keyof {
  readonly [K in keyof Table as K extends string ? (string extends K ? never : K) : never]: true
}

/** What a table is made from: implementations, and tables whose entries it brings along. */
type ImplementationSource = Implementation | Node.ForeignImplementations

type KeysOf<Source> = Source extends Implementation
  ? BindingKey<Source['op']>
  : string & KnownKeys<Source>

/**
 * A table of implementations under a `name` (used in reports and obligation
 * names). An implementation in the list wins over one that a table in the
 * list, or a derived operation's own table, brings along under the same
 * `id@version`; two in the list, or two different ones brought along, are
 * refused. The table does not change once made: make another with
 * `Operation.override` or `Operation.restrict`.
 */
export const implementations = <const List extends ReadonlyArray<ImplementationSource>>(
  name: string,
  ...list: List
): OperationImplementations<KeysOf<List[number]>> => {
  const caller = 'Operation.implementations'
  const entries = new Map<string, Implementation>()
  const tables: Array<Node.ForeignImplementations> = []
  for (const item of list as ReadonlyArray<ImplementationSource>) {
    if (madeAs(item) === 'table') {
      tables.push(item as Node.ForeignImplementations)
      continue
    }
    if (madeAs(item) !== 'binding') throw Node.unmadePart(caller, 'an implementation')
    const implementation = item as Implementation
    const previous = entries.get(implementation.key)
    if (previous !== undefined) {
      throw boundTwice(
        `[metakit] ${caller}`,
        implementation.key,
        previous.op,
        implementation.op,
        `is implemented twice in "${name}"; pass one implementation per operation and version`,
      )
    }
    entries.set(implementation.key, implementation)
    if (implementation.requires !== undefined) tables.push(implementation.requires)
  }
  // A table already holds what its own derived operations brought, so one level reaches every depth.
  const given = new Set(entries.keys())
  for (const table of tables) {
    for (const [key, implementation] of implementationsMeta(table, caller).entries) {
      if (given.has(key)) continue
      const brought = entries.get(key)
      if (brought !== undefined && brought.entry !== implementation.entry) {
        throw new Error(
          `[metakit] ${caller}: "${name}" is given two implementations of "${key}" by the tables it is made from; pass the one to use in the list.`,
        )
      }
      entries.set(key, implementation)
    }
  }
  // cast: the keys are those of the list, which a loop over it does not say.
  return tableOf(name, entries) as OperationImplementations<KeysOf<List[number]>>
}

/** `base` with every implementation of `changes`, which wins where both hold one. */
export const override = <
  Base extends Node.ForeignImplementations,
  Changes extends Node.ForeignImplementations,
>(
  base: Base,
  changes: Changes,
): OperationImplementations<string & (KnownKeys<Base> | KnownKeys<Changes>)> =>
  // cast: a table's record type says the keys it was given, which the two arguments' types name.
  overridden(base, changes, 'Operation.override') as OperationImplementations<
    string & (KnownKeys<Base> | KnownKeys<Changes>)
  >

/**
 * `table` with only the implementations of `operations`. One bound to another
 * operation of the same id and version is left out too, and a derived
 * operation that needs one left out is refused by name where it is called.
 */
export const restrict = (
  table: Node.ForeignImplementations,
  operations: ReadonlyArray<Implementable>,
): OperationImplementations => {
  const caller = 'Operation.restrict'
  // One function may define an operation per Schema under one id and version, so a name may list several.
  const kept = operations.map(op => [bindingKey(op, caller), op] as const)
  return restricted(
    table,
    (key, { op }) =>
      kept.some(([name, wanted]) => name === key && Option.isNone(bindingDifference(op, wanted))),
    caller,
  )
}

export { implementationsMeta, type ImplementationsMeta } from './implementationTableMake.js'
