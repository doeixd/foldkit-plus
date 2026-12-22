/** Which of the machines at hand has the definitions a segment pins. */
import { Effect, Match, Option } from 'effect'
import type { AnyMachine } from './historyTypes.js'
import type { StateSchema } from './journalFold.js'
import { pinnedAs, pinsOf } from './journalPins.js'
import { fromLog } from './journalSegment.js'
import type { ForeignIds, Own } from './journalTake.js'
import type { JournalSegment } from './journalTypes.js'
import { hasOwn } from './platform.js'

/** How the definitions a segment pins stand to the machine it was checked with. */
export type SegmentIdentity =
  | { readonly _tag: 'Pinned' }
  /** The segment pins no hash for these, or an arm it pins needs them and it does not name them, so nothing says whether they changed. */
  | {
      readonly _tag: 'Unknown'
      readonly arms: ReadonlyArray<string>
      readonly foreign: ReadonlyArray<string>
    }
  /** No machine given has the definitions the segment pins; these are other ones, or gone. */
  | {
      readonly _tag: 'Drifted'
      readonly arms: ReadonlyArray<string>
      readonly foreign: ReadonlyArray<string>
    }
  /** Several machines given have the segment's state Schema, and its pins prefer none. */
  | { readonly _tag: 'Ambiguous' }
  /** No machine given has the segment's state Schema. */
  | { readonly _tag: 'NoMachine' }

export interface Choice {
  readonly identity: SegmentIdentity
  /** The machine to run the segment with; none where there is no one machine. */
  readonly machine: Option.Option<AnyMachine>
  /** A state Schema the segment is folded with; none where no machine has it. */
  readonly schema: Option.Option<StateSchema<unknown>>
}

const namedArms = (segment: JournalSegment): ReadonlyArray<string> => {
  const rejected = segment.entries.flatMap(({ command }) =>
    Match.valueTags(command, {
      Sent: () => [],
      Rejected: ({ arm }) => Option.toArray(fromLog(arm)),
    }),
  )
  return [...new Set([...Object.keys(segment.pins.arms), ...rejected])]
}

/** The machine among `machines` that has the definitions `segment` pins. */
export const chosen = (
  segment: JournalSegment,
  machines: ReadonlyArray<AnyMachine>,
  identities: Own<ForeignIds>,
): Effect.Effect<Choice> =>
  Effect.gen(function* () {
    const pinnedArms = Object.keys(segment.pins.arms)
    const named = namedArms(segment)
    const alike: Array<{ readonly machine: AnyMachine; readonly identity: SegmentIdentity }> = []
    for (const machine of machines) {
      const hashed = yield* Effect.option(pinsOf(machine, pinnedArms, identities))
      if (Option.isNone(hashed) || hashed.value.stateSchema !== segment.pins.stateSchema) continue
      const changed = pinnedAs(segment.pins, hashed.value, 'Changed', 'Gone')
      const gone = named.filter(arm => !hasOwn(machine.transitions, arm))
      const unknown = pinnedAs(segment.pins, hashed.value, 'Unknown', 'Missing')
      const arms = [...new Set([...changed.arms, ...gone])]
      alike.push({
        machine,
        identity:
          arms.length + changed.foreign.length > 0
            ? { _tag: 'Drifted', arms, foreign: changed.foreign }
            : unknown.arms.length + unknown.foreign.length > 0
              ? { _tag: 'Unknown', ...unknown }
              : { _tag: 'Pinned' },
      })
    }
    const first = alike[0]
    if (first === undefined) {
      return {
        identity: { _tag: 'NoMachine' },
        machine: Option.none(),
        schema: Option.none(),
      }
    }
    // cast: a machine's state Schema decodes its state
    const schema = Option.some(first.machine.stateSchema as StateSchema<unknown>)
    // Machines that have every hash the segment pins run it alike, so any of them will do.
    const pinned = alike.find(({ identity }) => identity._tag === 'Pinned')
    if (pinned !== undefined) {
      return { identity: pinned.identity, machine: Option.some(pinned.machine), schema }
    }
    const unknown = alike.filter(({ identity }) => identity._tag === 'Unknown')
    const candidates = unknown.length > 0 ? unknown : alike
    return candidates.length === 1
      ? { identity: candidates[0]!.identity, machine: Option.some(candidates[0]!.machine), schema }
      : { identity: { _tag: 'Ambiguous' }, machine: Option.none(), schema }
  })
