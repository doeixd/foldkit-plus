/** The old wire distinguishes omitted forms (logical storage) and explicit
 * positions (declared). Only a logical read under a declared prefix needs
 * the full plan. The node tree always holds the same closed representation.
 */
import type { HeldRead } from './nodeTree.js'
import { type ReadPlan, freeRead } from './readPlan.js'
import { isArray } from './platform.js'

export type WireRead =
  | ReadonlyArray<HeldRead>
  | { readonly positions: ReadonlyArray<HeldRead>; readonly terminal: 'logical' }

export const hasDeclaredPosition = (positions: ReadonlyArray<HeldRead>): boolean => {
  for (let at = 0; at < positions.length; at++) if (positions[at] !== 'storage') return true
  return false
}
export const wireForms = (read: ReadPlan): { readonly forms?: WireRead } => {
  if (read.terminal === 'declared') return { forms: read.positions }
  if (hasDeclaredPosition(read.positions))
    return { forms: { positions: read.positions, terminal: read.terminal } }
  return {}
}
const explicit = (forms: WireRead): forms is ReadonlyArray<HeldRead> => isArray(forms)
export const fromWire = (forms: WireRead | undefined, length: number): ReadPlan => {
  if (forms === undefined) return freeRead(length)
  if (explicit(forms)) return { positions: forms, terminal: 'declared' }
  return forms
}
