/**
 * The `Written` stage a step runs, made where the transition is assembled
 * from the whole checks it keeps, so a step that keeps none (one loaded from
 * records) carries none of the code that finds an occurrence's place and
 * what made it owe its check.
 */
import { Option, Result } from 'effect'
import * as Path from './path.js'
import { readAt } from './pathStore.js'
import { Segment } from './storedPath.js'
import { storedPlace } from './storedPlace.js'
import { Origin, Refused, Why, whyOf } from './transitionStep.js'
import type { WrittenStage } from './transitionShape.js'
import type { StepCheck } from './wholeCheck.js'

/** A whole check the step keeps, and the place of the state it checks. */
export interface Owed {
  readonly at: ReadonlyArray<string>
  readonly check: StepCheck
}

/**
 * The stage that checks each of `owed` on the candidate, in order (the bound
 * Schema at the root first, then each carried one in placement order); a
 * place that holds no value owes nothing. Each check is handed what its
 * place held `before` the step too, so where that is known to pass it checks
 * only what the step changed.
 */
export const writtenStage = (owed: ReadonlyArray<Owed>): WrittenStage => ({
  refusal: (before, candidate, writes) => {
    for (const owner of owed) {
      const held = ownedAt(owner.at, candidate)
      if (Option.isNone(held)) continue
      const checked = owner.check(earlierAt(owner.at, before), held.value)
      if (Result.isSuccess(checked)) continue
      const place = storedPlace(candidate, owner.at)
      return Option.some(
        new Refused({
          why: whyOf(checked.failure, 'Written', place, at =>
            Why.Invalid({ origin: originOf(writes, candidate, place, at), at }),
          ),
        }),
      )
    }
    return Option.none()
  },
  under: path => writtenStage(owed.map(({ at, check }) => ({ at: [...path, ...at], check }))),
})

/**
 * The value a carried Schema owns at `at`, read as a lifted child reads its
 * state: an `Option` on the way holds its value. None where no value is
 * there (absent, null, or an empty `Option`): such a place owes nothing.
 */
const ownedAt = (at: ReadonlyArray<string>, candidate: unknown): Option.Option<unknown> => {
  let current: Option.Option<unknown> = Option.some(candidate)
  for (const segment of at) {
    current = Option.flatMap(current, value =>
      Option.flatMap(readAt([segment], value, false), held =>
        Option.fromNullishOr(Path.readable(held)),
      ),
    )
  }
  return current
}

/**
 * What `at` held before the step, which a check reads only to take a
 * shortcut: undefined where nothing is there, or where reading it throws (a
 * getter of an opaque value the step replaced), so the check answers as part
 * (a)'s does of the candidate alone.
 */
const earlierAt = (at: ReadonlyArray<string>, before: unknown): unknown => {
  try {
    return Option.getOrUndefined(ownedAt(at, before))
  } catch {
    return undefined
  }
}

/** A segment as a stored path compares it: a declared field and a runtime key of one name are one place. */
const nameOf = (segment: Segment): string =>
  Segment.$match(segment, {
    Field: ({ name }) => String(name),
    Index: ({ index }) => String(index),
    Key: ({ key }) => String(key),
  })

const startsWith = (path: ReadonlyArray<Segment>, prefix: ReadonlyArray<Segment>): boolean =>
  prefix.length <= path.length && prefix.every((segment, i) => nameOf(segment) === nameOf(path[i]!))

/**
 * Why the place `at` owed its check: the first listed write whose target is
 * a prefix or an extension of `at`; else the first inside the occurrence at
 * `place`; else the selection of `place`.
 */
const originOf = (
  writes: ReadonlyArray<{ readonly target: ReadonlyArray<string> }>,
  candidate: unknown,
  place: ReadonlyArray<Segment>,
  at: ReadonlyArray<Segment>,
): Origin => {
  const targets = writes.map(write => [write.target, storedPlace(candidate, write.target)] as const)
  const reaching =
    targets.find(([, stored]) => startsWith(at, stored) || startsWith(stored, at)) ??
    targets.find(([, stored]) => startsWith(stored, place))
  return reaching === undefined
    ? Origin.Selection({ place })
    : Origin.Write({ target: reaching[0] })
}
