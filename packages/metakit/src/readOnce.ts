/**
 * How a deciding reader that is handed a caller's value with no Schema
 * beside it (an expression's environment, read by evaluation, partial
 * evaluation and a compiled expression) reads it once: in the copy's lazy
 * mode (`reading`), each own property on a path read once by its
 * descriptor and each value a path ends at walked once (`copyRead`). Plain
 * data the walk read whole (data properties only: no accessor, no hole, no
 * value that holds itself) is given back as the caller's own object, so a
 * reader that compares by identity (an observed write, a footprint, `find`'s
 * element, a kept view, a resumed state) still finds it. An Effect `Option`
 * is read as Effect reads it (`effectOption`): what it holds is walked, an
 * accessor `_tag` or `value` refused. Every other kind of object (a `Map`,
 * `Set`, `Date`, keyed list, whose rows are then read one at a time, class
 * instance, `Data` value or `HashSet`) is read in place, as its own methods
 * answer for it. It builds on the plain walk alone (`copyWalk.ts`), no
 * copier of a built-in, and imports nothing of Effect.
 */
import {
  type Copying,
  fieldOnce,
  type Guide,
  isObject,
  isPlainArray,
  isPlainRecord,
  isStop,
  NOT_MINE,
  Stop,
  walkWith,
} from './copyWalk.js'
import { effectOption } from './loweredOption.js'
import { ownKeys, put } from './platform.js'

/** The walk of a reader that reads every object neither plain nor an `Option` in place. */
const readWalk = /* @__PURE__ */ walkWith((_side, _guide, value) => value)

/** Where a refusal names a part of a value no Schema describes: its position or its key. */
export type Place =
  | { readonly _tag: 'Index'; readonly index: number }
  | { readonly _tag: 'Key'; readonly key: unknown }

/** An Effect `Option` as Effect reads it: what a `Some` holds walked, an accessor refused unrun; the `Option` itself given back. */
const optionRead = (value: object, walk: (held: unknown) => unknown): unknown => {
  const read = effectOption(value)
  if (read === undefined) return NOT_MINE
  if (read.read === 'accessor')
    return new Stop<Place>([], 'an Option whose tag or value is an accessor')
  if (read.read === 'none') return value
  const part = walk(read.held)
  return isStop(part) ? part : value
}

/** How a reader reads a value no Schema describes, once. */
export const readGuide: Guide<undefined, Place> = {
  fields: () => key => ({ guide: undefined, segment: { _tag: 'Key', key } }),
  inherited: () => undefined,
  index: () => undefined,
  element: () => undefined,
  entry: () => [undefined, undefined],
  kind: (_, value, _proto, _earlier, copy) =>
    optionRead(value, held => copy(undefined, held, undefined)),
  indexSegment: index => ({ _tag: 'Index', index }),
  keySegment: key => ({ _tag: 'Key', key }),
}

/** `value` walked once in `state` (lazy mode, `reading`): the value itself, or the `Stop` that refuses it. */
export const copyRead = (value: unknown, state: Copying): unknown =>
  readWalk(readGuide, undefined, value, undefined, state)

/**
 * A value on a path as a reader in lazy mode walks it: the caller's plain
 * record or array as it is, read a property at a time (`fieldOnce`); any
 * other object walked once (`copyRead`), or the `Stop` that refuses it.
 */
export const onTheWay = (value: unknown, state: Copying): unknown =>
  !isObject(value) || isPlainRecord(value) || isPlainArray(value) ? value : copyRead(value, state)

/**
 * The environment a reader in lazy mode starts from: the caller's own
 * plain record where each of its own properties, read once by its
 * descriptor, is data; else a plain record of them, where `stopped` says
 * what a property no walk reads (an accessor) holds instead, or that it is
 * left out, so a fold that extends it runs no getter. Any other value is the
 * value itself, walked as it is read.
 */
export const rooted = (
  env: unknown,
  state: Copying,
  stopped: (stop: Stop<unknown>) => { readonly value: unknown } | undefined,
): unknown => {
  if (!isObject(env) || !isPlainRecord(env)) return env
  const out = {}
  let plain = true
  const keys = ownKeys(env)
  for (let at = 0; at < keys.length; at++) {
    const key = keys[at]!
    let read = fieldOnce<unknown>(env, key, state)
    if (isStop<unknown>(read)) {
      plain = false
      read = stopped(read)
    }
    // Defined, not assigned: `__proto__` as an own key is a field.
    if (read !== undefined) put(out, key, read.value)
  }
  // Plain data is the caller's own environment, so a reader keyed by it (an opaque body's one run a step) finds it.
  return plain ? env : out
}
