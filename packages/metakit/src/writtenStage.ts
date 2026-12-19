/**
 * The `Written` stage a step runs, made where the transition is assembled
 * from the whole checks it keeps, so a step that keeps none (one loaded from
 * records) carries none of the code that finds an occurrence's place and
 * what made it owe its check.
 */
import { Option, Result } from 'effect'
import { isRefusal } from './nodeOps.js'
import { isHeldList, readable, readAt, rowAtSegment, storeAt } from './pathStore.js'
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
  protoOf,
  put,
  same,
} from './platform.js'
import { copying, isObject, isStop, ours, standsAsGiven, Stop } from './stateCopy.js'
import { noneProto, someOf, someProto } from './stateCopyForms.js'
import { Segment } from './storedPath.js'
import { storedPlace } from './storedPlace.js'
import { Origin, Refused, Why, whyOf } from './transitionStep.js'
import type { WrittenStage } from './transitionShape.js'
import type { StepCheck, StepCopy } from './stepCheck.js'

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
  copy: given => {
    const copies = copying()
    // Where no Schema binds the root, the way to each carried place is copied first (`spineOf`).
    const unbound = owed[0] !== undefined && owed[0].at.length > 0
    let next = given
    for (let each = 0; each < owed.length; each++) {
      const owner = owed[each]!
      const place = (): ReadonlyArray<Segment> => storedPlace(next, owner.at)
      let copy: unknown
      let held: Option.Option<unknown>
      try {
        if (unbound) {
          const spine = spineOf(owner.at, next)
          if (isStop<Segment>(spine)) {
            return Result.fail(
              new Refused({
                why: Why.Invalid({ origin: Origin.Selection({ place: place() }), at: spine.at }),
              }),
            )
          }
          next = spine
        }
        held = ownedAt(owner.at, next)
        if (Option.isNone(held)) continue
        copy = owner.copy(held.value, copies)
      } catch {
        return Result.fail(
          new Refused({
            why: Why.Unreadable({
              stage: 'State',
              at: place(),
              kind: 'a value whose reading throws',
            }),
          }),
        )
      }
      if (isStop<Segment>(copy)) {
        const at = concat(place(), copy.at)
        return Result.fail(
          new Refused({
            why:
              copy.kind === undefined
                ? Why.Invalid({ origin: Origin.Selection({ place: place() }), at })
                : Why.Unreadable({ stage: 'State', at, kind: copy.kind }),
          }),
        )
      }
      if (copy === held.value) continue
      next = owner.at.length === 0 ? copy : putOwned(owner.at, next, copy)
    }
    // A start the Schemas refuse is the caller's fault, named as such; a copy that
    // passed is known to pass, so a step from a state a step gave checks nothing more here.
    return checkOwners(owed, undefined, next, 'State', (_, at) => Why.State({ at }))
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
): Result.Result<unknown, Refused> => {
  const state = copying()
  let next = candidate
  for (let each = 0; each < owed.length; each++) {
    const owner = owed[each]!
    const held = ownedAt(owner.at, next)
    if (Option.isNone(held)) continue
    const checked = owner.check(earlierAt(owner.at, before), held.value, state)
    const place = (): ReadonlyArray<Segment> => storedPlace(next, owner.at)
    if (Result.isFailure(checked)) {
      return Result.fail(
        new Refused({
          why: whyOf(checked.failure, stage, place(), at => invalid(place(), at, next)),
        }),
      )
    }
    if (checked.success === held.value) continue
    if (owner.at.length === 0) {
      next = checked.success
      continue
    }
    // A place no earlier owner copied (no Schema binds the root): its copy is put there.
    try {
      next = putOwned(owner.at, next, checked.success)
    } catch {
      return Result.fail(
        new Refused({
          why: Why.Invalid({ origin: Origin.Selection({ place: place() }), at: place() }),
        }),
      )
    }
  }
  return Result.succeed(next)
}

/**
 * `value` with each part on the way to `at` read once, by its own data
 * properties, into a plain copy (a `Some` into a `Some` of Effect's, a held
 * list's row through the list's own `setAt`), where no Schema binds the
 * root, so no stage after `State` reads the caller's value on the way to a
 * carried place; what lies beside the way is kept as it is, unread, and a
 * value a copy made is taken as it is. A part
 * on the way that is not data (a getter) is the `Stop` that refuses it,
 * named from the root; a read that throws is thrown, for the stage to refuse.
 */
const spineOf = (at: ReadonlyArray<string>, value: unknown, from = 0): unknown => {
  if (from >= at.length || !isObject(value) || ours.has(value)) return value
  const proto: unknown = protoOf(value)
  if (proto === noneProto) return value
  if (proto === someProto) {
    const held = descriptorOf(value, 'value')
    if (held === undefined || !hasOwn(held, 'value')) return new Stop<Segment>([], undefined)
    const inner = spineOf(at, held.value, from)
    return isStop(inner) ? inner : someOf(inner)
  }
  const segment = at[from]!
  if (isHeldList(value)) {
    const row = rowAtSegment(value, segment)
    if (Option.isNone(row)) return value
    const inner = spineOf(at, row.value, from + 1)
    if (isStop<Segment>(inner)) return inner.under(Segment.Index({ index: +segment }))
    // held list's method: a `Keyed`'s, frozen, or a caller's, as a write through the list calls it
    const next = value.setAt(+segment, inner)
    if (isRefusal(next)) throw next
    return next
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
    const part = key === segment ? spineOf(at, descriptor.value, from + 1) : descriptor.value
    if (isStop<Segment>(part)) return part.under(name)
    put(out, key, part)
  }
  return out
}

/** What a carried Schema's place holds one `segment` below `value`, an `Option` read as what it holds; none where nothing is there. */
const into = (segment: string, value: unknown): Option.Option<unknown> =>
  Option.flatMap(readAt([segment], value), held => Option.fromNullishOr(readable(held)))

/**
 * The value a carried Schema owns at `at`, read as a lifted child reads its
 * state: an `Option` on the way holds its value. None where no value is
 * there (absent, null, or an empty `Option`): such a place owes nothing.
 */
const ownedAt = (at: ReadonlyArray<string>, candidate: unknown): Option.Option<unknown> => {
  let current: Option.Option<unknown> = Option.some(candidate)
  for (let each = 0; each < at.length; each++) {
    const segment = at[each]!
    current = Option.flatMap(current, value => into(segment, value))
  }
  return current
}

/** `state` with `value` at the place `ownedAt` reads at `at`, from position `from`: through an `Option` on the way, kept one. */
const putOwned = (at: ReadonlyArray<string>, state: unknown, value: unknown, from = 0): unknown => {
  if (Option.isOption(state)) {
    return Option.isSome(state) ? someOf(putOwned(at, state.value, value, from)) : state
  }
  if (from >= at.length) return value
  const head = [at[from]!]
  const child = Option.getOrUndefined(readAt(head, state))
  return storeAt(head, state, putOwned(at, child, value, from + 1))
}

/**
 * What `at` held before the step, which a check reads only to take a
 * shortcut: read only through values a copy made, so no trap of a state the
 * caller built runs once the step's copies are made; undefined where
 * nothing is there, a value on the way is not one a copy made, or reading
 * it throws, so the check answers as part (a)'s does of the candidate alone.
 */
const earlierAt = (at: ReadonlyArray<string>, before: unknown): unknown => {
  let current = before
  try {
    for (let each = 0; each < at.length; each++) {
      if (!isObject(current) || !ours.has(current)) return undefined
      const next = into(at[each]!, current)
      if (Option.isNone(next)) return undefined
      current = next.value
    }
    return current
  } catch {
    return undefined
  }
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
