/** A read plan a caller wrote, taken once into one MetaKit holds: apart from the plan, since no step takes one. */
import { Option } from 'effect'
import type { HeldRead } from './nodeTree.js'
import { freeze, hasOwn, isArray, isPlainObject, put, some } from './platform.js'
import { HELD_READS, type ReadPlan } from './readPlan.js'

const isForm = (part: unknown): part is HeldRead => some(HELD_READS, each => each === part)

/**
 * The plan `part` is of a path with `places` positions, read once and copied, or
 * none where it is no such plan. A longer list is refused before it is read.
 */
export const takeRead = (part: unknown, places: number): Option.Option<ReadPlan> => {
  if (!isPlainObject(part) || !hasOwn(part, 'positions') || !hasOwn(part, 'terminal'))
    return Option.none()
  const { positions, terminal } = part
  if (!isArray(positions) || (terminal !== 'logical' && terminal !== 'declared'))
    return Option.none()
  if (positions.length !== places) return Option.none()
  const held: Array<HeldRead> = []
  for (let at = 0; at < places; at++) {
    const form: unknown = hasOwn(positions, at) ? positions[at] : undefined
    if (!isForm(form)) return Option.none()
    put(held, at, form)
  }
  return Option.some(freeze({ positions: freeze(held), terminal }))
}

/** What a refusal of a plan says it wanted. */
export const READ_PLAN = 'a read plan, with one form more than it has segments, and a terminal'
