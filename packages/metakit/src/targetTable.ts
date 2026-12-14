/**
 * Exhaustive, collision-checked operator tables (`Table.for`, `Table.uniform`),
 * inspectable tagged rows (`Row.lower`, `Row.refuse`), static support-matrix
 * generation (`supportMatrix`), deterministic table identity (`tableIdentity`),
 * and target-typed public extension rows (`defineExtensionTarget`, `extensionRow`).
 */
import { Option, Result } from 'effect'
import { canonical, type Hashable } from './hash.js'
import { sha256Hex } from './hashSha256.js'
import type { SealedTable } from './targetTableBuilder.js'
import * as Row from './targetTableRow.js'

export * as Table from './targetTableBuilder.js'
export type { SealedTable, TableBuilder } from './targetTableBuilder.js'
export * as Row from './targetTableRow.js'
export type { LowerRow, RefusedRow, Row as TableRow } from './targetTableRow.js'

const TABLE_IDENTITY_DOMAIN = 'metakit/target-table@1' as const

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
