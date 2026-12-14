/**
 * Exhaustive, collision-checked operator tables (`Table.for`, `Table.uniform`),
 * inspectable tagged rows (`Row.lower`, `Row.refuse`), static support-matrix
 * generation (`supportMatrix`), deterministic table identity (`tableIdentity`),
 * and target-typed public extension rows (`defineExtensionTarget`, `extensionRow`).
 */
import { Match, Option, Pipeable, Result } from 'effect'
import { canonical, type Hashable } from './hash.js'
import { sha256Hex } from './hashSha256.js'
import type { ExactKeys, NoCollisions } from './kitStaged.js'

const RESERVED_TABLE_KEYS = new Set(['__proto__', 'constructor', 'prototype', 'then'])
type ReservedTableKey = '__proto__' | 'constructor' | 'prototype' | 'then'

const TABLE_IDENTITY_DOMAIN = 'metakit/target-table@1' as const

// Code-unit order, matching `hash.ts` and RFC 8785 key ordering.
const byCodeUnits = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

/** A row that lowers an operator, carrying an optional versioned cache identity. */
export interface LowerRow<Fn> {
  readonly _tag: 'Lower'
  readonly lower: Fn
  readonly identity: Option.Option<string>
}

/** A row that unconditionally refuses an operator with a static diagnostic reason. */
export interface RefusedRow {
  readonly _tag: 'Refuse'
  readonly reason: string
  readonly fix: Option.Option<string>
}

/** Tagged operator row: either a lowering function or an explicit static refusal. */
export type Row<Fn = unknown> = LowerRow<Fn> | RefusedRow

const lowerRow = <Fn>(lower: Fn, identity?: string): LowerRow<Fn> => {
  if (identity !== undefined && identity.trim().length === 0) {
    throw new Error('[metakit/targetTable] Row.lower: identity must be a non-empty string')
  }
  return Object.freeze({
    _tag: 'Lower',
    lower,
    identity: identity === undefined ? Option.none() : Option.some(identity),
  })
}

const refuseRow = (reason: string, fix?: string): RefusedRow => {
  if (reason.trim().length === 0) {
    throw new Error('[metakit/targetTable] Row.refuse: reason must be a non-empty string')
  }
  if (fix !== undefined && fix.trim().length === 0) {
    throw new Error('[metakit/targetTable] Row.refuse: fix must be a non-empty string')
  }
  return Object.freeze({
    _tag: 'Refuse',
    reason,
    fix: fix === undefined ? Option.none() : Option.some(fix),
  })
}

const matchRow = <Fn, A, B = A>(
  row: Row<Fn>,
  cases: {
    readonly Lower: (row: LowerRow<Fn>) => A
    readonly Refuse: (row: RefusedRow) => B
  },
) => Match.valueTags(row, cases)

const isLowerRow = <Fn>(row: Row<Fn>): row is LowerRow<Fn> => row._tag === 'Lower'
const isRefusedRow = <Fn>(row: Row<Fn>): row is RefusedRow => row._tag === 'Refuse'

/** Constructors and exhaustive matcher for tagged operator table rows. */
export const Row = {
  lower: lowerRow,
  refuse: refuseRow,
  match: matchRow,
  isLower: isLowerRow,
  isRefused: isRefusedRow,
} as const

type RowEntries<Allowed extends string, RowMap extends Readonly<Record<Allowed, unknown>>> = {
  readonly [K in Allowed]: Row<RowMap[K]>
}

type ReservedCheck<Added> = {
  readonly [K in keyof Added & ReservedTableKey]: {
    readonly 'reserved key': K
  }
}

type AddCheck<
  Allowed extends string,
  RowMap extends Readonly<Record<Allowed, unknown>>,
  Acc,
  Added,
> = Partial<RowEntries<Allowed, RowMap>> &
  NoCollisions<Acc, Added> &
  ExactKeys<Allowed, Added> &
  ReservedCheck<Added>

type MergeRows<A, B> = {
  readonly [K in keyof A | keyof B]: K extends keyof B ? B[K] : K extends keyof A ? A[K] : never
}

type MissingKeys<Allowed extends string, Acc> = Exclude<Allowed, keyof Acc>

type SealArgs<Allowed extends string, Acc> = [MissingKeys<Allowed, Acc>] extends [never]
  ? []
  : [missing: { readonly 'missing keys': MissingKeys<Allowed, Acc> }]

/** An immutable, sealed operator table covering every key in `Allowed`. */
export interface SealedTable<
  Allowed extends string,
  RowMap extends Readonly<Record<Allowed, unknown>>,
> {
  readonly _tag: 'SealedTable'
  readonly rows: Readonly<RowEntries<Allowed, RowMap>>
  readonly keys: ReadonlyArray<Allowed>
  readonly get: <K extends Allowed>(key: K) => Row<RowMap[K]>
}

/**
 * Pipeable builder accumulating disjoint operator groups until `.seal()`
 * proves every key of `Allowed` is covered.
 */
export interface TableBuilder<
  Allowed extends string,
  RowMap extends Readonly<Record<Allowed, unknown>>,
  Acc extends Readonly<Record<string, Row<unknown>>>,
>
  extends Pipeable.Pipeable {
  readonly add: <const Group extends AddCheck<Allowed, RowMap, Acc, Group>>(
    group: Group,
  ) => TableBuilder<Allowed, RowMap, MergeRows<Acc, Group>>
  readonly seal: (...args: SealArgs<Allowed, Acc>) => SealedTable<Allowed, RowMap>
}

const mergeClean = (
  prev: Readonly<Record<string, Row<unknown>>>,
  added: Readonly<Record<string, Row<unknown>>>,
  allowedSet: ReadonlySet<string> | undefined,
): Readonly<Record<string, Row<unknown>>> => {
  const merged = Object.create(null) as Record<string, Row<unknown>>
  for (const key of Object.keys(prev)) {
    Object.defineProperty(merged, key, {
      value: prev[key]!,
      enumerable: true,
      writable: false,
      configurable: false,
    })
  }
  for (const key of Object.keys(added)) {
    if (RESERVED_TABLE_KEYS.has(key)) {
      throw new Error(`[metakit/targetTable] Table.add: reserved key "${key}"`)
    }
    if (allowedSet !== undefined && !allowedSet.has(key)) {
      throw new Error(`[metakit/targetTable] Table.add: unknown key "${key}"`)
    }
    if (Object.hasOwn(merged, key)) {
      throw new Error(`[metakit/targetTable] Table.add: duplicate key "${key}"`)
    }
    const row = added[key]
    if (row === undefined) {
      throw new Error(`[metakit/targetTable] Table.add: missing row value for key "${key}"`)
    }
    Object.defineProperty(merged, key, {
      value: row,
      enumerable: true,
      writable: false,
      configurable: false,
    })
  }
  return Object.freeze(merged)
}

const makeTableBuilder = <
  Allowed extends string,
  RowMap extends Readonly<Record<Allowed, unknown>>,
  Acc extends Readonly<Record<string, Row<unknown>>>,
>(
  acc: Acc,
  allowedSet: ReadonlySet<string> | undefined,
): TableBuilder<Allowed, RowMap, Acc> => {
  const add: TableBuilder<Allowed, RowMap, Acc>['add'] = group => {
    const merged = mergeClean(acc, group as Readonly<Record<string, Row<unknown>>>, allowedSet)
    return makeTableBuilder<Allowed, RowMap, MergeRows<Acc, typeof group>>(
      merged as MergeRows<Acc, typeof group>,
      allowedSet,
    )
  }

  const seal = (): SealedTable<Allowed, RowMap> => {
    if (allowedSet !== undefined) {
      const missing: Array<string> = []
      for (const key of allowedSet) {
        if (!Object.hasOwn(acc, key)) missing.push(key)
      }
      if (missing.length > 0) {
        missing.sort(byCodeUnits)
        throw new Error(`[metakit/targetTable] Table.seal: missing keys: ${missing.join(', ')}`)
      }
    }
    const keys = Object.freeze(Object.keys(acc).sort(byCodeUnits) as Array<Allowed>)
    const rows = acc as unknown as Readonly<RowEntries<Allowed, RowMap>>
    return Object.freeze({
      _tag: 'SealedTable',
      rows,
      keys,
      get: <K extends Allowed>(key: K): Row<RowMap[K]> => {
        if (!Object.hasOwn(rows, key)) {
          throw new Error(`[metakit/targetTable] SealedTable.get: unknown key "${key}"`)
        }
        return rows[key]
      },
    })
  }

  return Object.freeze({
    pipe() {
      return Pipeable.pipeArguments(this, arguments)
    },
    add,
    // cast: `SealArgs` enforces completeness at the type level; runtime takes no arguments.
    seal: seal as TableBuilder<Allowed, RowMap, Acc>['seal'],
  })
}

const startFor = <Allowed extends string, RowMap extends Readonly<Record<Allowed, unknown>>>(
  allowed?: ReadonlyArray<Allowed>,
): TableBuilder<Allowed, RowMap, {}> => {
  const allowedSet = allowed === undefined ? undefined : new Set<string>(allowed)
  const empty = Object.freeze(Object.create(null)) as {}
  return makeTableBuilder<Allowed, RowMap, {}>(empty, allowedSet)
}

const startUniform = <Allowed extends string, Fn>(
  allowed?: ReadonlyArray<Allowed>,
): TableBuilder<Allowed, Readonly<Record<Allowed, Fn>>, {}> =>
  startFor<Allowed, Readonly<Record<Allowed, Fn>>>(allowed)

/** Pipeable builder entry points for dependent (`Table.for`) and uniform (`Table.uniform`) tables. */
export const Table = {
  for: startFor,
  uniform: startUniform,
} as const

/** One unconditionally refused operator entry in a static support matrix. */
export interface RefusedEntry<K extends string = string> {
  readonly key: K
  readonly reason: string
  readonly fix: Option.Option<string>
}

/** Static operator support matrix derived directly from a sealed table without running any row. */
export interface SupportMatrix<K extends string = string> {
  readonly supported: ReadonlyArray<K>
  readonly refused: ReadonlyArray<RefusedEntry<K>>
  readonly byKey: Readonly<Record<K, 'supported' | 'refused'>>
}

/** Derive a static operator support matrix directly from a sealed table's tagged rows. */
export const supportMatrix = <
  Allowed extends string,
  RowMap extends Readonly<Record<Allowed, unknown>>,
>(
  table: SealedTable<Allowed, RowMap>,
): SupportMatrix<Allowed> => {
  const supported: Array<Allowed> = []
  const refused: Array<RefusedEntry<Allowed>> = []
  const byKey = Object.create(null) as Record<Allowed, 'supported' | 'refused'>

  for (const key of table.keys) {
    const row = table.get(key)
    Row.match(row, {
      Lower: () => {
        supported.push(key)
        Object.defineProperty(byKey, key, {
          value: 'supported',
          enumerable: true,
          writable: false,
          configurable: false,
        })
      },
      Refuse: ({ reason, fix }) => {
        refused.push(Object.freeze({ key, reason, fix }))
        Object.defineProperty(byKey, key, {
          value: 'refused',
          enumerable: true,
          writable: false,
          configurable: false,
        })
      },
    })
  }

  return Object.freeze({
    supported: Object.freeze(supported),
    refused: Object.freeze(refused),
    byKey: Object.freeze(byKey),
  })
}

/** One canonical row entry in a sealed table's identity manifest. */
export type TableIdentityEntry<K extends string = string> =
  | {
      readonly _tag: 'Lower'
      readonly key: K
      readonly identity: Option.Option<string>
    }
  | {
      readonly _tag: 'Refuse'
      readonly key: K
      readonly reason: string
    }

/** Deterministic digest and per-row manifest derived from a sealed table. */
export interface TableIdentity<K extends string = string> {
  readonly domain: typeof TABLE_IDENTITY_DOMAIN
  readonly digest: string
  readonly entries: ReadonlyArray<TableIdentityEntry<K>>
  /** Keys of `Lower` rows that did not declare an explicit cache `identity`. */
  readonly unidentified: ReadonlyArray<K>
  /** True when every `Lower` row in the table declared an explicit `identity`. */
  readonly complete: boolean
}

/**
 * Compute a deterministic digest and manifest for a sealed table directly from
 * each row's `identity` (or static refusal reason), eliminating parallel
 * identity side-tables.
 */
export const tableIdentity = <
  Allowed extends string,
  RowMap extends Readonly<Record<Allowed, unknown>>,
>(
  table: SealedTable<Allowed, RowMap>,
): TableIdentity<Allowed> => {
  const entries: Array<TableIdentityEntry<Allowed>> = []
  const unidentified: Array<Allowed> = []
  const payload: Array<Hashable> = []

  for (const key of table.keys) {
    const row = table.get(key)
    Row.match(row, {
      Lower: ({ identity }) => {
        if (Option.isNone(identity)) unidentified.push(key)
        entries.push(Object.freeze({ _tag: 'Lower', key, identity }))
        payload.push({
          key,
          kind: 'lower',
          identity: Option.isSome(identity) ? identity.value : null,
        })
      },
      Refuse: ({ reason }) => {
        entries.push(Object.freeze({ _tag: 'Refuse', key, reason }))
        payload.push({ key, kind: 'refuse', reason })
      },
    })
  }

  const encoded = canonical([TABLE_IDENTITY_DOMAIN, payload])
  if (Result.isFailure(encoded)) {
    throw new Error(`[metakit/targetTable] tableIdentity: ${encoded.failure.detail}`)
  }

  return Object.freeze({
    domain: TABLE_IDENTITY_DOMAIN,
    digest: `sha256:${sha256Hex(encoded.success)}`,
    entries: Object.freeze(entries),
    unidentified: Object.freeze(unidentified),
    complete: unidentified.length === 0,
  })
}

/**
 * Public extension contract declared by a target: specifies the safe `Spec`
 * shape custom operations supply without exposing target-internal compiler
 * context, and optional static dialect names.
 */
export interface ExtensionTarget<
  Id extends string,
  SpecConstraint,
  Dialects extends string = never,
> {
  readonly _tag: 'ExtensionTarget'
  readonly id: Id
  readonly dialects: ReadonlyArray<Dialects>
  /** Phantom carrier preserving the target's safe spec constraint. */
  readonly _spec?: (spec: SpecConstraint) => void
  readonly supportedDialects?: (spec: SpecConstraint) => ReadonlyArray<Dialects>
}

/** Target-typed safe extension specification for a custom operation `Op`. */
export interface RowSpec<Op, Spec> {
  readonly op: Op
  readonly spec: Spec
  readonly identity?: string | undefined
}

/**
 * A safe, target-typed extension row binding an operation reference to its
 * target-specific `Spec` (preserving static dialect keys) and optional cache
 * identity.
 */
export interface ExtensionRow<TargetId extends string, Op, Spec, Dialects extends string = never> {
  readonly _tag: 'ExtensionRow'
  readonly targetId: TargetId
  readonly op: Op
  readonly spec: Spec
  readonly identity: Option.Option<string>
  readonly supportedDialects: ReadonlyArray<Dialects>
}

/** Define a public extension target with its safe `SpecConstraint` and optional dialect names. */
export const defineExtensionTarget = <
  const Id extends string,
  SpecConstraint,
  const Dialects extends string = never,
>(config: {
  readonly id: Id
  readonly dialects?: ReadonlyArray<Dialects> | undefined
  readonly supportedDialects?: (spec: SpecConstraint) => ReadonlyArray<Dialects>
}): ExtensionTarget<Id, SpecConstraint, Dialects> => {
  if (config.id.trim().length === 0) {
    throw new Error('[metakit/targetTable] defineExtensionTarget: id must be a non-empty string')
  }
  const dialects = Object.freeze([...(config.dialects ?? [])])
  return Object.freeze({
    _tag: 'ExtensionTarget',
    id: config.id,
    dialects,
    ...(config.supportedDialects === undefined
      ? {}
      : { supportedDialects: config.supportedDialects }),
  })
}

const detectDialects = <Dialects extends string>(
  dialects: ReadonlyArray<Dialects>,
  spec: unknown,
): ReadonlyArray<Dialects> => {
  if (dialects.length === 0 || spec === null || typeof spec !== 'object') {
    return Object.freeze([])
  }
  const record = spec as Readonly<Record<string, unknown>>
  const found: Array<Dialects> = []
  for (const dialect of dialects) {
    if (Object.hasOwn(record, dialect) && record[dialect] !== undefined) {
      found.push(dialect)
    }
  }
  return Object.freeze(found)
}

/**
 * Construct a safe, target-typed extension row for `op`, preserving the exact
 * static type of `spec` (including dialect keys) without exposing target-internal
 * compiler state.
 */
export const extensionRow = <
  TargetId extends string,
  SpecConstraint,
  Dialects extends string,
  Op,
  const Spec extends SpecConstraint,
>(
  target: ExtensionTarget<TargetId, SpecConstraint, Dialects>,
  rowSpec: RowSpec<Op, Spec>,
): ExtensionRow<TargetId, Op, Spec, Dialects> => {
  if (rowSpec.identity !== undefined && rowSpec.identity.trim().length === 0) {
    throw new Error('[metakit/targetTable] extensionRow: identity must be a non-empty string')
  }
  const supported =
    target.supportedDialects !== undefined
      ? Object.freeze([...target.supportedDialects(rowSpec.spec)])
      : detectDialects(target.dialects, rowSpec.spec)
  return Object.freeze({
    _tag: 'ExtensionRow',
    targetId: target.id,
    op: rowSpec.op,
    spec: rowSpec.spec,
    identity: rowSpec.identity === undefined ? Option.none() : Option.some(rowSpec.identity),
    supportedDialects: supported,
  })
}
