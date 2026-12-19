/**
 * How a deciding reader that is handed a caller's value with no Schema
 * beside it (an expression's environment, read by evaluation, partial
 * evaluation and a compiled expression) reads it once: in the copy's lazy
 * mode (`reading`), each own property on a path read once by its
 * descriptor and each value a path ends at copied once (`copyRead`). An
 * Effect `Option` is read as Effect reads it (`effectOption`), rebuilt
 * where its reader hands it Effect's prototypes and read in place where
 * none are handed (a page, which holds none). Every other kind of object (a
 * `Map`, `Set`, `Date`, keyed list, whose rows are then read one at a time,
 * class instance, `Data` value or `HashSet`) is read in place, as its own
 * methods answer for it. It builds on the plain walk alone (`copyWalk.ts`),
 * no copier of a built-in, and imports nothing of Effect.
 */
import {
  type Copying,
  fieldOnce,
  type Guide,
  isObject,
  isPlainArray,
  isPlainRecord,
  isStop,
  keep,
  NOT_MINE,
  settled,
  Stop,
  walkWith,
} from './copyWalk.js'
import { effectOption } from './loweredOption.js'
import { create, ownKeys, put } from './platform.js'

/** The walk of a reader that reads every object neither plain nor an `Option` in place. */
const readWalk = /* @__PURE__ */ walkWith((_side, _guide, value) => value)

/**
 * Effect's `Option`, as a reader that imports Effect hands it: the
 * prototypes of its `Some` and its `None`, read off `Option.some(0)` and
 * `Option.none()`. A copy given them knows an Effect `Option` by those
 * prototypes and rebuilds one; a copy given none reads one in place.
 */
export interface EffectOptions {
  readonly someProto: object
  readonly noneProto: object
}

/** Where a refusal names a part of a value no Schema describes: its position or its key. */
export type Place =
  | { readonly _tag: 'Index'; readonly index: number }
  | { readonly _tag: 'Key'; readonly key: unknown }

/** How a reader reads a value no Schema describes, once. */
export type ReadGuide = Guide<undefined, Place>

/** An Effect `Option` as Effect reads it, rebuilt of `effect`'s prototypes; in place where `effect` gives none of its prototypes. */
const optionCopy = (
  effect: EffectOptions | undefined,
  value: object,
  proto: object | null,
  copy: (value: unknown) => unknown,
  state: Copying,
): unknown => {
  const read = effectOption(value)
  if (read === undefined) return NOT_MINE
  if (read.read === 'accessor')
    return new Stop<Place>([], 'an Option whose tag or value is an accessor')
  const own = effect !== undefined && (proto === effect.someProto || proto === effect.noneProto)
  if (!own) return value
  if (read.read === 'none') return keep(create(effect.noneProto), true, state)
  const part = copy(read.held)
  if (isStop(part)) return part
  // Defined, not assigned: no setter a caller adds to `Object.prototype` runs.
  const out: object = create(effect.someProto)
  put(out, 'value', part)
  return keep(out, settled(part), state)
}

/** The guide of a reader that reads a value no Schema describes, handed Effect's `Option` (`effect`) where it imports Effect. */
export const readGuide = (effect: EffectOptions | undefined): ReadGuide => ({
  fields: () => key => ({ guide: undefined, segment: { _tag: 'Key', key } }),
  inherited: () => undefined,
  index: () => undefined,
  element: () => undefined,
  entry: () => [undefined, undefined],
  kind: (_, value, proto, _earlier, copy, state) =>
    optionCopy(effect, value, proto, held => copy(undefined, held, undefined), state),
  indexSegment: index => ({ _tag: 'Index', index }),
  keySegment: key => ({ _tag: 'Key', key }),
})

/** A copy of `value`, made once in `state` (lazy mode, `reading`), or the `Stop` that refuses it. */
export const copyRead = (guide: ReadGuide, value: unknown, state: Copying): unknown =>
  readWalk(guide, undefined, value, undefined, state)

/**
 * A value on a path as a reader in lazy mode walks it: the caller's plain
 * record or array as it is, read a property at a time (`fieldOnce`); any
 * other object off its copy, or the `Stop` that refuses it.
 */
export const onTheWay = (guide: ReadGuide, value: unknown, state: Copying): unknown =>
  !isObject(value) || isPlainRecord(value) || isPlainArray(value)
    ? value
    : copyRead(guide, value, state)

/**
 * The environment a reader in lazy mode starts from: a plain record of the
 * caller's own properties, each read once by its descriptor, so a fold
 * that extends it reads none of the caller's again; `stopped` says what a
 * property no copy reads (an accessor) holds instead, or that it is left
 * out. Any other value is the value itself, read off its copy as it is read.
 */
export const rooted = (
  env: unknown,
  state: Copying,
  stopped: (stop: Stop<unknown>) => { readonly value: unknown } | undefined,
): unknown => {
  if (!isObject(env) || !isPlainRecord(env)) return env
  const out = {}
  const keys = ownKeys(env)
  for (let at = 0; at < keys.length; at++) {
    const key = keys[at]!
    let read = fieldOnce<unknown>(env, key, state)
    if (isStop<unknown>(read)) read = stopped(read)
    // Defined, not assigned: `__proto__` as an own key is a field.
    if (read !== undefined) put(out, key, read.value)
  }
  return out
}
