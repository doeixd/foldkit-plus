/**
 * How a table of implementations is made (`implementationTable.ts` says what
 * it is): from bound implementations, from another table with some replaced,
 * or from another with some left out. The table keeps the implementation each
 * entry came from, so every table a table is made from says as much as the
 * first.
 */
import { atRead } from './foreignFrame.js'
import { made } from './made.js'
import type { ForeignImplementation, ForeignImplementations } from './foreignImplementation.js'
import type { Implementation } from './operationImplementations.js'
import { create, facts, freeze, put } from './platform.js'
import { askTable, EMPTY_FOREIGN, invocations, type ForeignFault } from './implementationTable.js'

/** The name a table was given, and the implementation behind each entry. */
export interface ImplementationsMeta {
  readonly name: string
  readonly entries: ReadonlyMap<string, Implementation>
}

const metas = /* @__PURE__ */ facts<ForeignImplementations, ImplementationsMeta>() // state: what each table was made from; each entry dies with its table

const NONE: ImplementationsMeta = { name: '', entries: new Map() }

/** What `table` was made from: none for the empty one; a table this copy did not make throws, naming `caller`. */
const metaOf = (table: ForeignImplementations, caller: string): ImplementationsMeta =>
  metas.get(askTable(table, caller)) ?? NONE

/**
 * The name and the bound implementations of `table`, in a map of the caller's
 * own: tables made from this one read the record, which no caller holds.
 */
export const implementationsMeta = (
  table: ForeignImplementations,
  caller = 'Operation.implementationsMeta',
): ImplementationsMeta => {
  const { name, entries } = metaOf(table, caller)
  return { name, entries: new Map(entries) }
}

/** The table of `entries`: frozen, with no prototype a name could be read off. The caller made every entry. */
export const tableOf = (
  name: string,
  entries: ReadonlyMap<string, Implementation>,
  watch?: (fault: ForeignFault) => void,
): ForeignImplementations => {
  const record: Record<string, ForeignImplementation> = create(null)
  for (const [key, { entry }] of entries) put(record, key, entry)
  // cast: this is the one place a table is made, and the record says so.
  const table = made('table', record as ForeignImplementations)
  // A map of the table's own: the one it was given may still be written.
  invocations.set(table, freeze({ atRead, watch }))
  metas.set(table, { name, entries: new Map(entries) })
  return table
}

/**
 * `table` made again as one that lists in `faults` each fault a call through
 * it meets, once for each kind, whether or not the refusal it gives reaches
 * the answer: `any` and `coalesce` can settle past one.
 */
export const watched = (
  table: ForeignImplementations = EMPTY_FOREIGN,
): {
  readonly table: ForeignImplementations
  readonly faults: ReadonlyArray<ForeignFault>
} => {
  const { name, entries } = metaOf(table, 'History')
  const faults: Array<ForeignFault> = []
  const again = tableOf(name, entries, met => {
    const known = faults.some(
      ({ operation, fault }) => operation === met.operation && fault === met.fault,
    )
    if (!known) faults.push(met)
  })
  return { table: again, faults }
}

/** `base` with every entry of `changes`, which wins where both hold one. */
export const overridden = (
  base: ForeignImplementations,
  changes: ForeignImplementations,
  caller: string,
): ForeignImplementations => {
  const { name, entries } = metaOf(base, caller)
  return tableOf(name, new Map([...entries, ...metaOf(changes, caller).entries]))
}

/** `table` with only the entries `keep` holds of. */
export const restricted = (
  table: ForeignImplementations,
  keep: (key: string, implementation: Implementation) => boolean,
  caller: string,
): ForeignImplementations => {
  const { name, entries } = metaOf(table, caller)
  return tableOf(name, new Map([...entries].filter(([key, each]) => keep(key, each))))
}
