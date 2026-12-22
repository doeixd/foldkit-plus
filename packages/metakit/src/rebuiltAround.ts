/**
 * A value that is neither a plain object nor a list, built again around what
 * is made of each part it holds: what a caller's function is handed in place
 * of one (`handedOver.ts`), and a deciding reader's view of one
 * (`callerView.ts`). A leaf over the copiers, so whatever holds a value, a
 * node included, can ask it.
 */
import { Option, Redacted } from 'effect'
import { isEffectRedacted } from './effectValue.js'
import { type Copying, copying, type Guide, NOT_MINE } from './copyWalk.js'
import type { KeyedTable } from './keyedTable.js'
import { effectOption } from './loweredOption.js'
import { readerOf } from './loweredTable.js'
import { freeze, map } from './platform.js'
import { builtinCopy } from './stateCopyBuiltins.js'
import { rebuilds } from './stateCopyMarks.js'

/** The parts of a value no Schema describes, each named by nothing. */
const partsGuide: Guide<undefined, undefined> = {
  fields: () => () => ({ guide: undefined, segment: undefined }),
  inherited: () => undefined,
  index: () => undefined,
  element: () => undefined,
  entry: () => [undefined, undefined],
  kind: () => NOT_MINE,
  indexSegment: () => undefined,
  keySegment: () => undefined,
}

/** The copying of parts handed to a function: a built-in is always copied, and no copy is recorded as one a step may keep. */
export const apart = (): Copying => ({ ...copying(), apart: true })

/**
 * `value`, an object neither plain nor a list, rebuilt around `part` of each
 * value it holds: an `Option`, a `Redacted`, a keyed list, a class instance a
 * copy built, or a built-in. The `Stop` of one that is not rebuilt.
 */
export const rebuiltAround = (
  value: object,
  proto: object | null,
  part: (held: unknown) => unknown,
  state: Copying,
): unknown => {
  const option = effectOption(value)
  if (option?.read === 'some') return freeze(Option.some(part(option.held)))
  if (option?.read === 'none') return Option.none()
  if (isEffectRedacted(value)) {
    const { label } = value
    return Redacted.make(part(Redacted.value(value)), label === undefined ? undefined : { label })
  }
  const instance = rebuilds.get(value)?.(part)
  if (instance !== undefined) return instance
  const reader = readerOf(value)
  // cast: only a table is vouched for
  if (reader !== undefined)
    return reader.rebuild(value as KeyedTable, map(reader.rows(value as KeyedTable), part))
  return builtinCopy(partsGuide, undefined, value, proto, (_, held) => part(held), state)
}
