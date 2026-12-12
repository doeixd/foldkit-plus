import { entryAt, KeyedTable } from '../../src/keyedTable.js'
import { OrderIndex, PersistentMap } from '@doeixd/metakit/kept'

/** Fields a kept state holds that are its definition or its read-time cache, not its kept state. */
const notState: ReadonlySet<string> = new Set(['spec', 'keyOrder', 'outerEnv', 'current', 'dirty'])

const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

/**
 * A kept state as plain data, for item 1's second clause: a keyed table as its
 * entries in order without their order keys (which a relabel renumbers), a map
 * as its entries by key, an order index as its entries in order. Equal views
 * mean equal kept state, auxiliary indexes included. A reduce's `current` is
 * left out: it is the value read last, marked unknown by `dirty` until read
 * (item 24(d)), and compared through the state's outcome instead.
 */
export const keptView = (value: unknown): unknown => {
  if (value instanceof KeyedTable) {
    const out = new Array<unknown>(value.size)
    for (let i = 0; i < value.size; i++) {
      const [, key, row] = entryAt(value, i)
      out[i] = [key, keptView(row)]
    }
    return { table: out }
  }
  if (value instanceof PersistentMap) {
    return {
      map: value
        .entries()
        .map(([key, held]) => [JSON.stringify(key) ?? String(key), keptView(held)] as const)
        .sort((a, b) => compareText(a[0], b[0])),
    }
  }
  if (value instanceof OrderIndex) {
    return { order: value.toArray().map(e => [e.key, keptView(e.sortKey), keptView(e.value)]) }
  }
  if (Array.isArray(value)) return value.map(keptView)
  if (
    typeof value === 'object' &&
    value !== null &&
    Object.getPrototypeOf(value) === Object.prototype
  ) {
    const out: Record<string, unknown> = {}
    for (const [name, held] of Object.entries(value)) {
      if (!notState.has(name)) out[name] = keptView(held)
    }
    return out
  }
  return value
}
