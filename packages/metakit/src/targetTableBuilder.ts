/**
 * Exhaustive, collision-checked pipeable operator table builders (`Table.for`,
 * `Table.uniform`) and immutable `SealedTable`.
 */
import { Pipeable } from 'effect'
import type { ExactKeys, NoCollisions } from './kitStaged.js'
import type { Row } from './targetTableRow.js'

const RESERVED_TABLE_KEYS = new Set(['__proto__', 'constructor', 'prototype', 'then'])
type ReservedTableKey = '__proto__' | 'constructor' | 'prototype' | 'then'

// Code-unit order, matching `hash.ts` and RFC 8785 key ordering.
const byCodeUnits = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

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

export { startFor as for, startUniform as uniform }
