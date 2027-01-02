/**
 * The `Written` stage a step runs, made where the transition is assembled
 * from the whole checks it keeps, so a step that keeps none (one loaded from
 * records) carries none of the code that finds an occurrence's place and
 * what made it owe its check.
 */
import { classWriteFailed, editRecord } from './stateCopyMarks.js'
import { Option, Result } from 'effect'
import { effectOption } from './loweredOption.js'
import { isRefusal } from './nodeOps.js'
import { isHeldList, readable, readAt, rowAtSegment, storeWith } from './pathStore.js'
import {
  asText,
  concat,
  descriptorOf,
  every,
  find,
  hasOwn,
  isArray,
  map,
  ownKeys,
  put,
  same,
} from './platform.js'
import {
  copying,
  isObject,
  isStop,
  ours,
  standsAsGiven,
  admissionOf,
  type StepAdmission,
  Stop,
} from './stateCopy.js'
import { noneOf, someOf } from './stateCopyForms.js'
import { Segment } from './storedPath.js'
import { storedPlace } from './storedPlace.js'
import { classRefusal, Origin, Refused, Why, whyOf } from './transitionStep.js'
import type { WrittenStage } from './transitionShape.js'
import type { StepCheck, StepCopy } from './stepCheck.js'
import type { WholeFailure } from './wholeCheck.js'

/** A whole check the step keeps, the copy it reads the given state by, and the place of the state it checks. */
export interface Owed {
  readonly at: ReadonlyArray<string>
  readonly check: StepCheck
  readonly copy: StepCopy
}

/**
 * The stage that checks each of `owed` on the candidate, in order (the bound
 * Schema at the root first, then each carried one in placement order); a
 * place that holds no value owes nothing. Each check is handed what its
 * place held `before` the step too, so where that is known to pass it checks
 * only what the step changed. It gives the state the checks made: each
 * check's copy put at its place. The copies one step makes are shared, so a
 * later owner inside an earlier one's place checks that copy as it is.
 */
export const writtenStage = (owed: ReadonlyArray<Owed>): WrittenStage => ({
  copy: (given, frame?: StepAdmission) => {
    const copies = copying()
    const admission = admissionOf(frame)
    // Where no Schema binds the root, the way to each carried place is copied first (`along`).
    const unbound = owed[0] !== undefined && owed[0].at.length > 0
    let next = given
    for (let each = 0; each < owed.length; each++) {
      const owner = owed[each]!
      const refused: { stop?: Stop<Segment> } = {}
      let walked: unknown
      try {
        // The only reads of the caller's value: what runs after this reads the copy alone.
        walked = along(
          {
            at: owner.at,
            kept: !unbound,
            put: held => {
              const copy = owner.copy(held, copies, admission)
              if (!isStop<Segment>(copy)) return copy
              refused.stop = copy
              return held
            },
          },
          next,
        )
      } catch {
        return Result.fail(
          new Refused({
            why: Why.Unreadable({
              stage: 'State',
              at: storedPlace(next, owner.at),
              kind: 'a value whose reading throws',
            }),
          }),
        )
      }
      const { stop } = refused
      if (stop !== undefined) {
        const at = concat(storedPlace(next, owner.at), stop.at)
        return Result.fail(
          new Refused({
            why:
              stop.kind === undefined
                ? Why.State({ at })
                : Why.Unreadable({ stage: 'State', at, kind: stop.kind }),
          }),
        )
      }
      if (isStop<Segment>(walked))
        return Result.fail(new Refused({ why: Why.State({ at: walked.at }) }))
      next = walked
    }
    // State checks the copies just made, including mutable values shared with input or supplied.
    // Written starts fresh because evaluation can change those values in place.
    return checkOwners(owed, undefined, next, 'State', (_, at) => Why.State({ at }), copies)
  },
  check: (before, candidate, writes, given = before) => {
    // A step whose writes changed nothing makes no state: it hands back the one it was given,
    // which the `State` stage checked, checked again where a part a copy made may have changed
    // in place since.
    if (same(candidate, before) && standsAsGiven(given)) return Result.succeed(given)
    return checkOwners(owed, before, candidate, 'Written', (place, at, next) =>
      Why.Invalid({ origin: originOf(writes, next, place, at), at }),
    )
  },
  under: path => writtenStage(map(owed, owner => ({ ...owner, at: concat(path, owner.at) }))),
})

/**
 * `candidate` checked against each of `owed` at its place, in order, each
 * handed what its place held `before` (undefined at `State`, which checks a
 * start whole unless a copy is known to pass), with each check's copy put at
 * its place; a failure refused at `stage`, an `Invalid` one as `invalid`
 * names it from the place, the failing part and the state checked so far.
 */
const checkOwners = (
  owed: ReadonlyArray<Owed>,
  before: unknown,
  candidate: unknown,
  stage: 'State' | 'Written',
  invalid: (place: ReadonlyArray<Segment>, at: ReadonlyArray<Segment>, next: unknown) => Why,
  state = copying(),
): Result.Result<unknown, Refused> => {
  let next = candidate
  for (let each = 0; each < owed.length; each++) {
    const owner = owed[each]!
    const refused: { failure?: WholeFailure } = {}
    let walked: unknown
    try {
      walked = along(
        {
          at: owner.at,
          kept: true,
          put: held => {
            const checked = owner.check(earlierAt(owner.at, before), held, state)
            if (Result.isSuccess(checked)) return checked.success
            refused.failure = checked.failure
            return held
          },
        },
        next,
      )
    } catch (thrown) {
      // A held list refuses a row that takes a key another row holds. Nothing here reads the
      // caller's value, so any other throw is a fault of the code that ran, and is thrown on.
      if (thrown === classWriteFailed) return classRefusal(owner.at)
      if (!isRefusal(thrown)) throw thrown
      const at = storedPlace(next, owner.at)
      return Result.fail(
        new Refused({
          why:
            stage === 'State'
              ? Why.State({ at })
              : Why.Invalid({ origin: Origin.Selection({ place: at }), at }),
        }),
      )
    }
    const { failure } = refused
    if (failure !== undefined) {
      const place = storedPlace(next, owner.at)
      return Result.fail(
        new Refused({ why: whyOf(failure, stage, place, at => invalid(place, at, next)) }),
      )
    }
    next = walked
  }
  return Result.succeed(next)
}

/** A walk to the value a carried Schema owns. */
interface Way {
  readonly at: ReadonlyArray<string>
  /** Whether a copy made every value on the way, so one is copied again only where the value below it changed. */
  readonly kept: boolean
  /** What to put in place of the value the way leads to. */
  readonly put: (held: unknown) => unknown
}

/**
 * `value` with `way.put` of the value at `way.at` put there: the one walk
 * that finds a carried place, reads it and writes it, so each part on the way
 * is read once and no answer is asked for twice. An `Option` on the way, the
 * root and the place included, is opened at every level, as evaluation reads
 * one where no Schema says otherwise (`heldAt`), and stays as it is held. A
 * place that holds no value (absent, null, or an empty `Option`) owes
 * nothing: `put` is not asked.
 *
 * Where no Schema binds the root (`way.kept` false) each part on the way is
 * the caller's: it is read by its own data properties into a plain copy, so
 * no stage after `State` reads the caller's; what lies beside the way is kept
 * as it is, unread. A part that is not data (a getter) is the `Stop` that
 * refuses it, named from the root; a read that throws is thrown.
 */
const along = (way: Way, value: unknown, from = 0): unknown => {
  // A whole state is no place on a way: its own Schema reads it, an `Option` included.
  if (way.at.length === 0) return way.put(value)
  const last = from >= way.at.length
  if (!isObject(value)) {
    return last && value !== null && value !== undefined ? way.put(value) : value
  }
  const kept = way.kept || ours.has(value)
  const option = effectOption(value)
  if (option !== undefined) {
    if (option.read === 'accessor') return new Stop<Segment>([], undefined)
    if (option.read === 'none') return kept ? value : noneOf()
    const inner = along(way, option.held, from)
    if (isStop<Segment>(inner)) return inner
    return kept && same(inner, option.held) ? value : someOf(inner)
  }
  if (last) return way.put(value)
  const segment = way.at[from]!
  if (isHeldList(value)) {
    const row = rowAtSegment(value, segment)
    if (Option.isNone(row)) return value
    const inner = along(way, row.value, from + 1)
    if (isStop<Segment>(inner)) return inner.under(Segment.Index({ index: +segment }))
    if (same(inner, row.value)) return value
    // held list's method: a `Keyed`'s, frozen, or a caller's, as a write through the list calls it
    const next = value.setAt(+segment, inner)
    if (isRefusal(next)) throw next
    return next
  }
  if (kept) {
    const held = readAt([segment], value)
    if (Option.isNone(held)) return value
    const inner = along(way, held.value, from + 1)
    return same(inner, held.value) ? value : storeWith([segment], value, inner, editRecord)
  }
  const list = isArray(value)
  const out: object = list ? [] : {}
  const keys = ownKeys(value)
  for (let each = 0; each < keys.length; each++) {
    const key = keys[each]!
    const descriptor = descriptorOf(value, key)
    if (descriptor === undefined || descriptor.enumerable !== true) continue
    const name: Segment = list
      ? Segment.Index({ index: +asText(key) })
      : Segment.Field({ name: asText(key) })
    if (!hasOwn(descriptor, 'value')) return new Stop<Segment>([name], undefined)
    const part = key === segment ? along(way, descriptor.value, from + 1) : descriptor.value
    if (isStop<Segment>(part)) return part.under(name)
    put(out, key, part)
  }
  return out
}

/** What a carried Schema's place holds one `segment` below `value`, an `Option` read as what it holds; none where nothing is there. */
const into = (segment: string, value: unknown): Option.Option<unknown> =>
  Option.flatMap(readAt([segment], value), held => Option.fromNullishOr(readable(held)))

/**
 * What `at` held before the step, which a check reads only to take a
 * shortcut: read only through values a copy made, so no trap of a value the
 * caller built can run or throw; undefined where nothing is there or a value
 * on the way is not one a copy made.
 */
const earlierAt = (at: ReadonlyArray<string>, before: unknown): unknown => {
  let current = before
  for (let each = 0; each < at.length; each++) {
    if (!isObject(current) || !ours.has(current)) return undefined
    const next = into(at[each]!, current)
    if (Option.isNone(next)) return undefined
    current = next.value
  }
  return current
}

/** A segment as a stored path compares it: a declared field and a runtime key of one name are one place. */
const nameOf = (segment: Segment): string =>
  Segment.$match(segment, {
    Field: ({ name }) => asText(name),
    Index: ({ index }) => asText(index),
    Key: ({ key }) => asText(key),
  })

const startsWith = (path: ReadonlyArray<Segment>, prefix: ReadonlyArray<Segment>): boolean =>
  prefix.length <= path.length &&
  every(prefix, (segment, at) => nameOf(segment) === nameOf(path[at]!))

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
  const targets = map(writes, write => ({
    target: write.target,
    stored: storedPlace(candidate, write.target),
  }))
  const reaching =
    find(targets, ({ stored }) => startsWith(at, stored) || startsWith(stored, at)) ??
    find(targets, ({ stored }) => startsWith(stored, place))
  return reaching === undefined
    ? Origin.Selection({ place })
    : Origin.Write({ target: reaching.target })
}
