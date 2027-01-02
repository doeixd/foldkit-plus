/**
 * How the lowered and compiled readers know an Option, without importing
 * Effect: the recogniser of an Effect `Option` (`effectValue.ts`), and the one
 * read of what a `Some` holds. The plain forms are `plainOption.ts`'s. Everything
 * is read by descriptors, so a getter never runs and a proxy's `get` and `has`
 * traps are never asked.
 */
import {
  isObject,
  create,
  dataOf,
  isArray,
  isPlainObject,
  listOf,
  marks,
  type Marks,
  objectProto,
  ownNames,
  protoOf,
  put,
  setItems,
  setProto,
  some,
} from './platform.js'
import { UNDECLARED_OPTION } from './portable.js'
import type { HeldRead } from './nodeTree.js'
import { effectOptionTag, found, isAccessor } from './effectValue.js'
import {
  ACCESSOR,
  directShape,
  NONE,
  type OptionRead,
  type OwnShape,
  plainOption,
} from './plainOption.js'

export const effectOption = (value: unknown, shape = directShape): OptionRead | undefined => {
  if (!isObject(value)) return undefined
  const tag = effectOptionTag(value, shape)
  if (tag === undefined) return undefined
  if (tag === 'accessor') return ACCESSOR
  if (tag === 'none') return NONE
  const held = found(value, 'value', shape)
  return isAccessor(held) ? ACCESSOR : { read: 'some', held: held?.value }
}

/** The Option `option` is, holding `held` in place of what it holds. */
export const someLike = (option: object, held: unknown, shape: OwnShape): object => {
  const out: object = create(shape.prototypeOf(option))
  put(out, 'value', held)
  return out
}

/** An Option in either form a compiled reader takes at a place its Schema declares one. */
export const optionOf = (value: unknown, shape = directShape): OptionRead | undefined =>
  isObject(value) ? (effectOption(value, shape) ?? plainOption(value, shape)) : undefined

/**
 * Whether a path's step from `owner` is into an Option its Schema declares none at: each position opens or
 * refuses its own first, so one still there is nobody's. It is asked where a field is found too: a
 * record may declare `value`, and an Option may be given keys of its own.
 */
export const stepsIntoOption = (owner: object, shape = directShape): boolean =>
  shape.prototypeOf(owner) !== objectProto && effectOptionTag(owner, shape) !== undefined

/** Host and page share the read of a place, including which absence it holds.
 * The host returns a refusal while a page throws its own refusal.
 */
export const opened = (
  value: unknown,
  form: HeldRead,
  shape: OwnShape | undefined,
  refuse: (detail: string) => unknown,
): unknown => {
  if (!isObject(value) || form === 'exact') return value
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
    return effectOption(value, shape) === undefined ? value : refuse(UNDECLARED_OPTION)

  let held: unknown = value
  let seen: Marks | undefined
  while (isObject(held)) {
    const inner = effectOption(held, shape)
    if (inner === undefined) return held
    if (inner.read !== 'some') return heldIn(inner)
    if (!isObject(inner.held)) return inner.held
    seen ??= marks()
    if (seen.has(held)) return refuse('a value that holds itself')
    seen.add(held)
    held = heldIn(inner)
  }
  return held
}

/**
 * Whether a plain value is or holds an Effect `Option` at any depth, which no value of a term does:
 * known by the recogniser the `'value'` read refuses one by (`heldAt`).
 */
export const holdsAnOption = (value: unknown): boolean => {
  if (!isObject(value)) return false
  if (effectOption(value) !== undefined) return true
  if (isArray(value)) return some(value, holdsAnOption)
  return isPlainObject(value) && some(ownNames(value), key => holdsAnOption(dataOf(value, key)))
}

/** Why a value read again is not stored at a place that holds it otherwise: the read gives the `Some` as a null. */
export const SOME_OF_NOTHING =
  'a Some that holds nothing, read again for a place that does not hold each part of it alike; declare the two places alike'

/** Why rows a term changed are not stored, where a parameter their list was given to does not say how each part of them is held. */
export const HELD_LOST =
  'rows read again by a place that says nothing of a part of them, and changed since; declare that part as the list does'

/** Whether a value as it is held has, at any depth, a `Some` that a term reads as nothing. */
export const readsSomeAsNothing = (value: unknown): boolean => {
  if (!isObject(value)) return false
  const option = effectOption(value)
  if (option !== undefined)
    return (
      option.read === 'some' && ((option.held ?? null) === null || readsSomeAsNothing(option.held))
    )
  if (isArray(value)) return some(value, readsSomeAsNothing)
  if (protoOf(value) === setProto) return some(listOf(setItems(value)), readsSomeAsNothing)
  return (
    isPlainObject(value) && some(ownNames(value), key => readsSomeAsNothing(dataOf(value, key)))
  )
}
