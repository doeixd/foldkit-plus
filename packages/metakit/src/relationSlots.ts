import { create } from './platform.js'
// Symbols cannot be weak keys on every engine. Keep one entry per symbol for
// both literal identity and source recognition. Only a fresh slot gets a name.
const freshSymbol = Symbol
const symbols: Record<symbol, { readonly id: number; readonly name: string | undefined }> =
  /* @__PURE__ */ create(null) // state: this copy's literal keys and relation slots
let nextSymbol = 0 // state: numbers each symbol once for in-process node keys

/** Naming a literal by a symbol it carries never makes that symbol a relation slot. */
export const symbolOf = (key: symbol): number =>
  (symbols[key] ??= { id: ++nextSymbol, name: undefined }).id

/** Whether this copy made the key for a fold's related source. */
export const isRelationSlot = (key: PropertyKey): boolean =>
  typeof key === 'symbol' && slotName(key) !== undefined

export const slotName = (key: symbol): string | undefined => symbols[key]?.name
export const relationSlot = (name: string): symbol => {
  const slot = freshSymbol(name)
  symbols[slot] = { id: ++nextSymbol, name }
  return slot
}
