/**
 * Whether a log spells an emitted record as a step emits it now. Until
 * `metakit-history@3` and `metakit-journal@4` a record held its values as the
 * state stores them (an `Option`, a key left out, `-0`); since, it holds what a
 * term reads. A log of either format or older may hold such records, and the
 * step that gave them has not changed: they are refused by name, and never said
 * to differ. All of this may go when no log of those formats matters.
 */
import { Option, type SchemaAST } from 'effect'
import { sameLive } from './journalSame.js'
import { isRefusal } from './nodeOps.js'
import { readWhole } from './readBySchema.js'
import type { WhyWire } from './historyWire.js'
import { unsaidSite } from './placeBefore.js'
import { dataOf, hasOwn, isArray, ownKeys, put } from './platform.js'
import { destinationOf } from './transitionEmit.js'
import type { EmitSpec } from './transitionShape.js'
import { isPlainRecord } from './transitionObserveSchema.js'

/** Where a record stands: the entry, and the arm whose step emitted it. */
export interface EmittedAt {
  readonly entry: number
  readonly arm: Option.Option<string>
}

/** A log carries a tag, not the conditional emit that fired. Where a destination
 * can give that tag, a missing key can be meaningful even beside a logical emit. */
export const declaredRecord = (emits: ReadonlyArray<EmitSpec>, record: unknown): boolean => {
  if (record === null || typeof record !== 'object') return false
  const tag = dataOf(record, '_tag')
  return emits.some(entry => entry.tag === tag && destinationOf(entry) !== undefined)
}

const entryOf = ({ entry, arm }: EmittedAt): string =>
  `entry ${entry}${Option.match(arm, { onNone: () => '', onSome: name => ` of arm "${name}"` })}`

/** What is said of a record spelled as it was before. */
export const spelledOtherwise = (place: EmittedAt): string =>
  `${entryOf(place)}: an emitted record is spelled otherwise than a step emits it now, so it may have been written before the format changed. Verify it with the version that wrote it, or start a new log from a checkpoint`

/**
 * What is said of an entry the history admits and the step refuses by name, since a null it writes
 * does not say which of two absences is meant: an earlier version stored one it chose. None for
 * any other refusal. The site names the place, as the wire keeps no more of a refusal.
 */
export const storedByGuess = (place: EmittedAt, why: WhyWire): Option.Option<string> => {
  if (why._tag !== 'Evaluation' || !why.at.startsWith(unsaidSite)) return Option.none()
  return Option.some(
    `${entryOf(place)}: the history admits it, and the step refuses its ${why.at}, an Option of a value that may be absent, as a null does not say which of the two is meant; an earlier version stored a none there. Make the arm write the whole value that holds it, from the state or from an input declared by the same Schema, and verify it again, or verify it with the version that wrote it`,
  )
}

/** Whether `record`, of the Schema of what a step emits, is what a term reads of it; so too where no term could say. */
export const isOwnReading = (ast: SchemaAST.AST, record: unknown): boolean => {
  const read = readWhole(ast, record)
  return isRefusal(read) || sameLive(record, read)
}

/** `held` with each null that `given` has where `held` has no key, at any depth; `held` itself where there is none. */
export const withNullsOf = (held: unknown, given: unknown): unknown => {
  if (isArray(held) && isArray(given)) {
    const items = held.map((item, at) => withNullsOf(item, given[at]))
    return items.some((item, at) => item !== held[at]) ? items : held
  }
  if (!isPlainRecord(held) || !isPlainRecord(given)) return held
  const out: Record<PropertyKey, unknown> = {}
  let changed = false
  for (const key of ownKeys(held)) {
    const before = Reflect.get(held, key)
    const after = hasOwn(given, key) ? withNullsOf(before, Reflect.get(given, key)) : before
    if (after !== before) changed = true
    put(out, key, after)
  }
  for (const key of ownKeys(given)) {
    if (hasOwn(held, key) || Reflect.get(given, key) !== null) continue
    changed = true
    put(out, key, null)
  }
  return changed ? out : held
}
