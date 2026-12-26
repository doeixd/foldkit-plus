/**
 * How the lowered and compiled readers know an Option, without importing
 * Effect: the recogniser of an Effect `Option` (`effectValue.ts`), and the one
 * read of what a `Some` holds. The plain forms are `plainOption.ts`'s. Everything
 * is read by descriptors, so a getter never runs and a proxy's `get` and `has`
 * traps are never asked.
 */
import type { Option } from 'effect'
import { marks, type Marks } from './platform.js'
import type { HeldRead } from './nodeTree.js'
import { found, isEffectOption } from './effectValue.js'
import {
  ACCESSOR,
  directShape,
  isAccessor,
  NONE,
  type OptionRead,
  type OwnShape,
  plainOption,
} from './plainOption.js'

export const asEffectOption = (value: unknown): Option.Option<unknown> | undefined => {
  if (!isEffectOption(value)) return undefined
  return value
}

/**
 * An Effect `Option`, whatever other own keys it has: a `Some` or a `None`, by
 * its `_tag`; undefined for a value Effect did not make one, a record that
 * spells its type id and an object of another tag under Effect's prototype
 * among them. Effect's own `Option.map` takes that last one for a `Some`.
 */
export const effectOption = (value: unknown, shape = directShape): OptionRead | undefined => {
  const option = asEffectOption(value)
  return option === undefined ? undefined : readEffectOption(option, shape)
}

export const readEffectOption = (
  value: Option.Option<unknown>,
  shape: OwnShape,
): OptionRead | undefined => {
  const tag = found(value, '_tag', shape.descriptor)
  if (isAccessor(tag)) return ACCESSOR
  if (tag?.value !== 'Some') return tag?.value === 'None' ? NONE : undefined
  const held = found(value, 'value', shape.descriptor)
  return isAccessor(held) ? ACCESSOR : { read: 'some', held: held?.value }
}

/** An Option in either form a compiled reader takes at a place its Schema declares one. */
export const optionOf = (value: unknown, shape = directShape): OptionRead | undefined =>
  typeof value === 'object' && value !== null
    ? (effectOption(value, shape) ?? plainOption(value, shape))
    : undefined

/** Host and page share the read of a place, including which absence it holds.
 * The host returns a refusal while a page throws its own refusal.
 */
export const opened = (
  value: unknown,
  form: HeldRead,
  shape: OwnShape | undefined,
  refuse: (detail: string) => unknown,
): unknown => {
  if (typeof value !== 'object' || value === null || form === 'exact') return value
  const heldIn = (option: OptionRead): unknown => {
    switch (option.read) {
      case 'none':
        return null
      case 'some':
        return option.held
      case 'accessor':
        return refuse('an Option whose tag or value is an accessor, which no reader runs')
    }
  }
  if (form === 'option') {
    const option = optionOf(value, shape)
    return option === undefined ? value : heldIn(option)
  }
  if (form === 'value')
    return effectOption(value, shape) === undefined
      ? value
      : refuse('an Effect Option where its Schema declares none')

  let held: unknown = value
  let seen: Marks | undefined
  while (typeof held === 'object' && held !== null) {
    const inner = effectOption(held, shape)
    if (inner === undefined) return held
    if (inner.read !== 'some') return heldIn(inner)
    if (typeof inner.held !== 'object' || inner.held === null) return inner.held
    seen ??= marks()
    if (seen.has(held)) return refuse('a value that holds itself')
    seen.add(held)
    held = heldIn(inner)
  }
  return held
}
