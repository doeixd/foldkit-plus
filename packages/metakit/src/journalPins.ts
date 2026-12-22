/**
 * A segment's pins: the hashes of the definitions that ran its entries. One
 * comparison of two pins, and what appending, migrating and verifying make of
 * its answers.
 */
import { Effect, Option } from 'effect'
import { computePins } from './historyRecord.js'
import type { AnyMachine, HistoryEncodeError } from './historyTypes.js'
import { fromLog, inLog } from './journalSegment.js'
import { noIds, type ForeignIds, type Own } from './journalTake.js'
import type { LogOption, SegmentPins } from './journalTypes.js'
import { hasOwn, put } from './platform.js'

const pinned = (record: Readonly<Record<string, Option.Option<string>>>) => {
  const out: Record<string, LogOption> = {}
  for (const name of Object.keys(record)) {
    put(out, name, inLog(record[name]!))
  }
  return out
}

/** The pins of `arms` as `machine` defines them now. */
export const pinsOf = (
  machine: AnyMachine,
  arms: ReadonlyArray<string>,
  identities: Own<ForeignIds>,
): Effect.Effect<SegmentPins, HistoryEncodeError> =>
  Effect.map(computePins(machine, arms, identities.value), pins => ({
    stateSchema: pins.stateSchema,
    arms: pinned(pins.arms),
    foreign: pinned(pins.foreign),
  }))

/**
 * How a definition's pin now stands to the one recorded: `Missing`, none was
 * recorded; `Gone`, one was and the machine has the definition no more;
 * `Unknown`, neither names a hash, which says nothing of whether it changed;
 * `Same`; or `Changed`, a hash that differs, came or went.
 */
type PinAnswer = 'Missing' | 'Gone' | HashAnswer

/** How the hashes of a definition that both have stand to each other. */
export type HashAnswer = 'Unknown' | 'Same' | 'Changed'

const comparePin = (
  recorded: Readonly<Record<string, LogOption>>,
  now: Readonly<Record<string, LogOption>>,
  name: string,
): PinAnswer => {
  if (!hasOwn(recorded, name)) return 'Missing'
  if (!hasOwn(now, name)) return 'Gone'
  return compareHash(fromLog(recorded[name]!), fromLog(now[name]!))
}

/** How the hash a definition has now, `is`, stands to the one recorded. */
export const compareHash = (was: Option.Option<string>, is: Option.Option<string>): HashAnswer => {
  if (Option.isNone(was)) return Option.isNone(is) ? 'Unknown' : 'Changed'
  return Option.contains(is, was.value) ? 'Same' : 'Changed'
}

const merged = (
  recorded: Readonly<Record<string, LogOption>>,
  now: Readonly<Record<string, LogOption>>,
): Option.Option<Readonly<Record<string, LogOption>>> => {
  const answers = Object.keys(now).map(name => [name, comparePin(recorded, now, name)] as const)
  if (answers.some(([, answer]) => answer === 'Changed')) return Option.none()
  const added = answers.filter(([, answer]) => answer === 'Missing')
  if (added.length === 0) return Option.some(recorded)
  const out = { ...recorded }
  for (const [name] of added) put(out, name, now[name]!)
  return Option.some(out)
}

/**
 * The pins of a segment once an entry pinned by `now` joins it; none where the
 * entry must open a segment of its own, so that no earlier one is relabelled:
 * where a definition the segment pins is another one now, or a foreign
 * operation it does not pin is one its earlier arms may have called.
 */
export const joinPins = (
  machine: AnyMachine,
  recorded: SegmentPins,
  now: SegmentPins,
): Effect.Effect<Option.Option<SegmentPins>, HistoryEncodeError> =>
  Effect.gen(function* () {
    const joined = Option.all([
      merged(recorded.arms, now.arms),
      merged(recorded.foreign, now.foreign),
    ])
    if (Option.isNone(joined)) return Option.none()
    const [arms, foreign] = joined.value
    if (arms === recorded.arms && foreign === recorded.foreign) return Option.some(recorded)
    if (foreign !== recorded.foreign) {
      // What the earlier arms call is known only of those that are the same now.
      const earlier = yield* pinsOf(machine, Object.keys(recorded.arms), noIds)
      const unsure = pinnedAs(recorded, earlier, 'Changed', 'Gone', 'Unknown').arms.length > 0
      const called = Object.keys(earlier.foreign).some(name => !hasOwn(recorded.foreign, name))
      if (unsure || called) return Option.none()
    }
    return Option.some({ stateSchema: recorded.stateSchema, arms, foreign })
  })

const namedAs = (
  recorded: Readonly<Record<string, LogOption>>,
  now: Readonly<Record<string, LogOption>>,
  answers: ReadonlyArray<PinAnswer>,
): ReadonlyArray<string> =>
  [...new Set([...Object.keys(recorded), ...Object.keys(now)])].filter(name =>
    answers.includes(comparePin(recorded, now, name)),
  )

/**
 * The arms and foreign operations that stand in one of `answers` between
 * `recorded`, a segment's pins, and `now`, those of the arms it pins as they
 * are defined now. What an arm needs and the segment does not pin is `Missing`.
 */
export const pinnedAs = (
  recorded: SegmentPins,
  now: SegmentPins,
  ...answers: ReadonlyArray<PinAnswer>
) => ({
  arms: namedAs(recorded.arms, now.arms, answers),
  foreign: namedAs(recorded.foreign, now.foreign, answers),
})
