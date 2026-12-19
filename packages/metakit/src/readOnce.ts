/**
 * How a deciding reader that is handed a caller's value with no Schema
 * beside it (an expression's environment, read by evaluation, partial
 * evaluation and a compiled expression) reads it once: in the copy's lazy
 * mode (`reading`), each own property on a path read once by its
 * descriptor and each value a path ends at walked once (`copyRead`): a
 * record's fields, a list's positions (not its elements, whose parts a fold
 * or a patch reads as it reads them, through the memo). Plain data the walk
 * read (data properties only: no accessor, no hole, no value that holds
 * itself) is given back as the caller's own object, so a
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
