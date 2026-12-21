/** What a read takes from an `Option`, one level at a place declared one and every level where no Schema is carried. */
import { effectOption } from './loweredOption.js'
import { Refusal } from './nodeOps.js'
import type { OptionRead } from './plainOption.js'

/** What `option` holds as a read gives it: null for a none; refused where reading it would run an accessor. */
export const heldIn = (option: OptionRead): unknown => {
  switch (option.read) {
    case 'none':
      return null
    case 'some':
      return option.held
    case 'accessor':
      return new Refusal({
        reason: 'unsupported',
        at: 'path',
        detail: 'an Option whose tag or value is an accessor, which no reader runs',
      })
  }
}

/**
 * `value` with the Effect `Option` it is, and every one held directly inside
 * it, opened: how a read with no Schema takes a value, so it gives no
 * `Option`. One that holds itself is refused, as a walk of a value refuses
 * one. A `Some` of a plain value, all but always the case, makes no set.
 */
export const opened = (value: unknown): unknown => {
  let held = value
  let seen: Set<unknown> | undefined
  for (let depth = 0; typeof held === 'object' && held !== null; depth++) {
    const inner = effectOption(held)
    if (inner === undefined) return held
    if (depth > 0) {
      seen ??= new Set([value])
      if (seen.has(held)) {
        return new Refusal({
          reason: 'unsupported',
          at: 'path',
          detail: 'a value that holds itself',
        })
      }
      seen.add(held)
    }
    held = heldIn(inner)
  }
  return held
}
