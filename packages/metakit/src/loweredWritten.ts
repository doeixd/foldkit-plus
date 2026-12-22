/**
 * The whole check a lowered step runs after its writes, on a value as a page holds
 * it: plain objects and arrays, keyed lists as keyed tables, a declared set as
 * a `Set`, an `Option` as its plain tagged shape. It reads the `PortableCheck` a transition recorded
 * of a Schema, which answers as `Schema.is` of it, and gives the stored place
 * of the first failure as the step's oracle (`wholeCheck.ts`) does:
 * - the parse's first issue, in the oracle's order (fields by name, as
 *   `checkOf` lists them; a list's places in order, then what it owes), at the
 *   node that owes it; a union that admits it under no member, an `Option`'s
 *   value, a set's element and a filter all at their own place, a keyed row
 *   by its key;
 * - then the value's decoded form under the member each union accepted:
 *   plain objects whose present fields are own enumerable data properties,
 *   dense plain arrays, a set's elements by position in insertion order.
 * It reads a copy of the state it made (`loweredCopy.ts`), never the page's
 * value but once, and gives the copy as the step's next state.
 * `Compile` declines a Schema whose check has no plain form, so every check
 * here is one the oracle makes. It imports nothing of Effect.
 */
import { copyChecked, type CopyGuide, copyGuide, type EffectOptions } from './loweredCopy.js'
import { earlierAt, ownedAt, type Owners, putOwned } from './loweredPlaces.js'
import { startsWith, storedPlace } from './loweredStoredPlace.js'
import { at as fieldAt, type Origin, type Segment, type Why } from './loweredBase.js'
import { Refusal } from './loweredRefusal.js'
import { claimsTable } from './loweredTable.js'
import { copiedOption, dataAt, field, formAt, index, passes } from './loweredWrittenCheck.js'
import { copying, type Copying, isObject, ours, standsAsGiven, isStop, Stop } from './stateCopy.js'
import {
  asText,
  concat,
  descriptorOf,
  find,
  hasOwn,
  isArray,
  map,
  ownKeys,
  put,
  same,
} from './platform.js'
import type { PortableCheck } from './valueCheck.js'

/** What a lowered step's checks of its next state give: the copy they checked, which is the state, or why it is refused. */
export type Written =
  | { readonly ok: true; readonly state: unknown }
  | { readonly ok: false; readonly why: Why }

const ROOT: ReadonlyArray<string> = []

/** A step whose writes changed nothing makes no state: it hands back the one it was given. */
const unchanged = (before: unknown, state: unknown, given: unknown): Written | undefined => {
  if (before !== undefined && same(state, before) && standsAsGiven(given))
    return { ok: true, state: given }
  return undefined
}

/** One kept Schema's copy, check and refusal at `owned` inside `next`; shared by flat and lifted steps. */
const writtenOwner = (
  check: PortableCheck,
  owned: ReadonlyArray<string>,
  next: unknown,
  value: unknown,
  earlier: unknown,
  targets: ReadonlyArray<ReadonlyArray<string>>,
  copies: Copying,
  guide: CopyGuide,
  stage: 'State' | 'Written',
): Written => {
  const copy = copyChecked(check, value, earlier, copies, guide)
  const failed = isStop<Segment>(copy)
    ? copy
    : passes(check, earlier, copy)
      ? undefined
      : dataAt(check, copy)
  if (failed !== undefined) {
    const place = storedPlace(next, owned)
    const at = concat(place, isStop<Segment>(failed) ? failed.at : failed)
    if (isStop<Segment>(failed) && failed.kind !== undefined) {
      return { ok: false, why: { _tag: 'Unreadable', stage, at, kind: failed.kind } }
    }
    // A start the Schemas refuse is the caller's, owed by no write.
    if (stage === 'State') return { ok: false, why: { _tag: 'State', at } }
    const stored = map(targets, target => ({ target, path: storedPlace(next, target) }))
    const reaching =
      find(stored, ({ path }) => startsWith(at, path) || startsWith(path, at)) ??
      find(stored, ({ path }) => startsWith(path, place))
    const origin: Origin =
      reaching === undefined
        ? { _tag: 'Selection', place }
        : { _tag: 'Write', target: reaching.target }
    return { ok: false, why: { _tag: 'Invalid', origin, at } }
  }
  return { ok: true, state: copy }
}

/**
 * The `Written` check of a flat step whose sole kept Schema binds the root:
 * runs the shared single-owner check at the root without pulling multi-owner
 * place traversal into the page.
 */
export const writtenRoot = (
  check: PortableCheck,
  before: unknown,
  state: unknown,
  targets: ReadonlyArray<ReadonlyArray<string>>,
  given: unknown = before,
  copies: Copying = copying(),
  guide: CopyGuide = copyGuide(undefined),
  stage: 'State' | 'Written' = 'Written',
): Written =>
  unchanged(before, state, given) ??
  writtenOwner(check, ROOT, state, state, before, targets, copies, guide, stage)

/**
 * The checks of the state a lowered step's writes left: each Schema it keeps
 * (`owners`, each a check and its place, the root first) checks a copy of
 * the value at its place, and the copy is put there. The first that fails
 * refuses the state as `Invalid` at the stored place (`Unreadable` where it
 * holds a value no copy rebuilds), its `origin` the first of `targets` that
 * reaches it, else the first inside the Schema's place, else that place's
 * selection. A place holding no value owes nothing. Where a place held,
 * `before` the step, a value MetaKit made and knows to pass, only what the
 * step changed is read. A `state` that is `before` itself hands back
 * `given`, the value the step was handed, as `Transition.step` hands it
 * (`standsAsGiven`); `before` is the copy of `given` the `State` stage made
 * (`copied`), whose copies (`copies`) the checks share.
 */
export const written = (
  owners: Owners,
  before: unknown,
  state: unknown,
  targets: ReadonlyArray<ReadonlyArray<string>>,
  given: unknown = before,
  copies: Copying = copying(),
  guide: CopyGuide = copyGuide(undefined),
  stage: 'State' | 'Written' = 'Written',
): Written => {
  const kept = unchanged(before, state, given)
  if (kept !== undefined) return kept
  let next = state
  for (let each = 0; each < owners.length; each++) {
    const check = owners[each]![0]
    const owned = owners[each]![1]
    const held = ownedAt(owners, each, next)
    if (held === undefined) continue
    const earlier = earlierAt(owners, each, before)
    const checked = writtenOwner(
      check,
      owned,
      next,
      held.value,
      earlier,
      targets,
      copies,
      guide,
      stage,
    )
    if (!checked.ok) return checked
    const copy = checked.state
    // The root's copy is the state; a carried place's copy is put at its place, which the copy
    // before it made, so the candidate is never read again once it is copied.
    if (owned.length === 0) next = copy
    else if (copy !== held.value) next = putOwned(owned, next, copy, 0, owners, each)
  }
  return { ok: true, state: next }
}

/** The refusal of `row`, the row by its `keyField` in the list at `list` under `base`, for `why`. */
const rowRefusal = (
  why: Why,
  base: unknown,
  list: ReadonlyArray<string>,
  keyField: string,
  row: unknown,
): Refusal =>
  new Refusal(
    'failed',
    'Machine.each',
    'the row is not a value of its Schema',
    underRow(
      why,
      concat(storedPlace(base, list), [{ _tag: 'Key', key: fieldAt(row, keyField) }]),
      list,
    ),
  )

/**
 * The row a `Machine.each` guard reads: `row`, the one its message addresses,
 * as the child's own checks (`owners`) copied it. Throws the step's refusal,
 * `State` at the row's place, where one refuses it.
 */
export const startedRow = (
  owners: Owners,
  base: unknown,
  list: ReadonlyArray<string>,
  keyField: string,
  row: unknown,
  guide: CopyGuide = copyGuide(undefined),
): unknown => {
  const started = written(owners, undefined, row, [], row, copying(), guide, 'State')
  if (!started.ok) throw rowRefusal(started.why, base, list, keyField, row)
  return started.state
}

/**
 * Throws, as the step's refusal, where `row`, a row a `Machine.each` patch
 * wrote, is not a value of each of the child's own checks (`owners`), as the
 * reference patch fold refuses it: at the row's place, named after the write to
 * the list. The guard has checked the row it replaced (`startedRow`).
 */
export const keptRow = (
  owners: Owners,
  base: unknown,
  list: ReadonlyArray<string>,
  keyField: string,
  row: unknown,
  guide: CopyGuide = copyGuide(undefined),
): void => {
  const checked = written(owners, undefined, row, [], row, copying(), guide)
  if (!checked.ok) throw rowRefusal(checked.why, base, list, keyField, row)
}

/** `why`, a refusal of a row's own checks, named at `place` and after the write to `list`. */
const underRow = (why: Why, place: ReadonlyArray<Segment>, list: ReadonlyArray<string>): Why => {
  switch (why._tag) {
    case 'Invalid':
      return { _tag: 'Invalid', origin: { _tag: 'Write', target: list }, at: concat(place, why.at) }
    case 'Unreadable':
    case 'Unavailable':
    case 'State':
      return { ...why, at: concat(place, why.at) }
    case 'Input':
    case 'Supplied':
    case 'UnknownMessage':
    case 'Guard':
    case 'GuardRefused':
    case 'Evaluation':
    case 'Unwritable':
      return why
    default:
      return why satisfies never
  }
}

/** Whether `value`, which `check` admits, is in decoded form under it: the half of the whole check `admits` does not make. */
export const decoded = (check: PortableCheck, value: unknown): boolean =>
  formAt(check, value) === undefined

/**
 * The `Input` and `Supplied` stages' check of an `Option` in the copy they
 * read (`copiedOption`: the plain form, or an Effect `Option` the copy
 * rebuilt), `admitsHeld` checking what a `Some` holds.
 */
export const admitsOption = (value: unknown, admitsHeld: (held: unknown) => boolean): boolean => {
  const option = copiedOption(value)
  return option?.read === 'none' || (option?.read === 'some' && admitsHeld(option.held))
}

/** What a lowered step's `Input` or `Supplied` stage reads:the copy its check then checks and every later stage reads; or why it is refused. */
export type Taken =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly why: Why }

/**
 * The read of a lowered step's `Input` or `Supplied` stage, as
 * `Transition.step` makes it: `value` read once, by its own data
 * properties, into a copy under `check`, which the stage's check (the
 * predicates `Compile` writes, then `decoded`) and every later stage read;
 * the caller's value is never read again. A read that throws or a value no
 * copy rebuilds refuses the step as `Unreadable` at `stage`, a part that is
 * not data as `stage`'s own refusal.
 */
export const taken = (
  check: PortableCheck,
  value: unknown,
  stage: 'Input' | 'Supplied',
  guide: CopyGuide = copyGuide(undefined),
): Taken => {
  const copy = copyChecked(check, value, undefined, copying(), guide)
  if (!isStop<Segment>(copy)) return { ok: true, value: copy }
  return {
    ok: false,
    why:
      copy.kind === undefined
        ? { _tag: stage }
        : { _tag: 'Unreadable', stage, at: copy.at, kind: copy.kind },
  }
}

/** What a lowered step's `State` stage gives: the copy every later stage reads, and the copies its checks share; or why it is refused. */
export type Copied =
  | { readonly ok: true; readonly state: unknown; readonly copies: Copying }
  | { readonly ok: false; readonly why: Why }

/**
 * `value` with each part on the way to `at` read once, by its own data
 * properties, into a plain copy, where no Schema binds the root, so no stage
 * after `State` reads the page's value on the way to a kept place; what lies
 * beside the way is kept as it is, unread, and a value a copy made is taken
 * as it is. A part on the way that is not data (a getter) is the `Stop` that
 * refuses it, named from the root; a keyed table on the way, whose rows no
 * Schema declares, is refused as `Unreadable`; a read that throws is thrown,
 * for the stage to refuse.
 */
const spineOf = (at: ReadonlyArray<string>, value: unknown, from = 0): unknown => {
  if (from >= at.length || !isObject(value) || ours.has(value)) return value
  if (claimsTable(value)) return new Stop<Segment>([], 'a keyed list no Schema above it declares')
  const list = isArray(value)
  const out: object = list ? [] : {}
  const keys = ownKeys(value)
  for (let each = 0; each < keys.length; each++) {
    const key = keys[each]!
    const descriptor = descriptorOf(value, key)
    if (descriptor === undefined || descriptor.enumerable !== true) continue
    const name: Segment = list ? index(+asText(key)) : field(asText(key))
    if (!hasOwn(descriptor, 'value')) return new Stop<Segment>([name], undefined)
    const part = key === at[from] ? spineOf(at, descriptor.value, from + 1) : descriptor.value
    if (isStop<Segment>(part)) return part.under(name)
    put(out, key, part)
  }
  return out
}

type OwnerCopied =
  | { readonly ok: true; readonly copy: unknown }
  | { readonly ok: false; readonly why: Why }

const thrownAt = (
  next: unknown,
  owned: ReadonlyArray<string>,
): { readonly ok: false; readonly why: Why } => ({
  ok: false,
  why: {
    _tag: 'Unreadable',
    stage: 'State',
    at: storedPlace(next, owned),
    kind: 'a value whose reading throws',
  },
})

/** One kept Schema's read-once copy at `owned` inside `next`; shared by flat and lifted steps. */
const copyOwner = (
  check: PortableCheck,
  owned: ReadonlyArray<string>,
  next: unknown,
  value: unknown,
  copies: Copying,
  guide: CopyGuide,
): OwnerCopied => {
  let copy: unknown
  try {
    copy = copyChecked(check, value, undefined, copies, guide)
  } catch {
    return thrownAt(next, owned)
  }
  if (isStop<Segment>(copy)) {
    const place = storedPlace(next, owned)
    const at = concat(place, copy.at)
    return {
      ok: false,
      why:
        copy.kind === undefined
          ? { _tag: 'State', at }
          : { _tag: 'Unreadable', stage: 'State', at, kind: copy.kind },
    }
  }
  return { ok: true, copy }
}

/**
 * The `State` stage of a flat step whose sole kept Schema binds the root:
 * copies and checks `given` through the shared single-owner path without
 * pulling multi-owner traversal or unbound spine copying into the page.
 */
export const copiedRoot = (
  check: PortableCheck,
  given: unknown,
  guide: CopyGuide = copyGuide(undefined),
): Copied => {
  const copies = copying()
  const copiedPart = copyOwner(check, ROOT, given, given, copies, guide)
  if (!copiedPart.ok) return copiedPart
  const checked = writtenRoot(
    check,
    undefined,
    copiedPart.copy,
    [],
    copiedPart.copy,
    copies,
    guide,
    'State',
  )
  return checked.ok ? { ok: true, state: checked.state, copies } : checked
}

/**
 * The `State` stage of a lowered step: the state it is `given`, read once
 * into a copy (each Schema it keeps copying the value at its place, the root
 * first). A read that throws refuses it as `Unreadable`, a value
 * no copy rebuilds as `Unreadable` and a part that is not data as `State`,
 * at the stored place. Where no Schema binds
 * the root, the way to each place is copied too (`spineOf`). The copy is
 * then checked as `written` checks it, a failure refused as `State`.
 */
export const copied = (
  owners: Owners,
  given: unknown,
  guide: CopyGuide = copyGuide(undefined),
): Copied => {
  const copies = copying()
  // Where no Schema binds the root, the way to each kept place is copied first (`spineOf`).
  const unbound = owners[0] !== undefined && owners[0][1].length > 0
  let next = given
  for (let each = 0; each < owners.length; each++) {
    const owned = owners[each]![1]
    let held: { readonly value: unknown } | undefined
    try {
      if (unbound) {
        const spine = spineOf(owned, next)
        if (isStop<Segment>(spine)) {
          return {
            ok: false,
            why:
              spine.kind === undefined
                ? { _tag: 'State', at: spine.at }
                : { _tag: 'Unreadable', stage: 'State', at: spine.at, kind: spine.kind },
          }
        }
        next = spine
      }
      held = ownedAt(owners, each, next)
    } catch {
      return thrownAt(next, owned)
    }
    if (held === undefined) continue
    const copiedPart = copyOwner(owners[each]![0], owned, next, held.value, copies, guide)
    if (!copiedPart.ok) return copiedPart
    if (copiedPart.copy !== held.value) {
      try {
        next =
          owned.length === 0
            ? copiedPart.copy
            : putOwned(owned, next, copiedPart.copy, 0, owners, each)
      } catch {
        return thrownAt(next, owned)
      }
    }
  }
  // A start the Schemas refuse is the caller's fault, named as such, as the
  // `Written` stage would find it of the copy; a copy that passed is known to pass after.
  const checked = written(owners, undefined, next, [], next, copies, guide, 'State')
  return checked.ok ? { ok: true, state: checked.state, copies } : checked
}

/**
 * `copiedRoot` and `writtenRoot` as `hostStages` gives the stages of a step
 * with several owners: apart, since a page that loads any definition
 * (`Interpreter.load`) runs the general stages alone.
 */
export const hostRootStages = (effect: EffectOptions) => {
  const guide = copyGuide(effect)
  return {
    copiedRoot: (check: PortableCheck, given: unknown): Copied => copiedRoot(check, given, guide),
    writtenRoot: (
      check: PortableCheck,
      before: unknown,
      state: unknown,
      targets: ReadonlyArray<ReadonlyArray<string>>,
      given: unknown = before,
      copies: Copying = copying(),
    ): Written => writtenRoot(check, before, state, targets, given, copies, guide),
  }
}

/**
 * The `State`, `Input` and written stages as a host that imports Effect runs
 * a step: each copy rebuilds an Effect `Option` of the prototypes `effect`
 * gives, where a page's refuses one.
 */
export const hostStages = (effect: EffectOptions) => {
  const guide = copyGuide(effect)
  return {
    copied: (owners: Owners, given: unknown): Copied => copied(owners, given, guide),
    taken: (check: PortableCheck, value: unknown, stage: 'Input' | 'Supplied'): Taken =>
      taken(check, value, stage, guide),
    written: (
      owners: Owners,
      before: unknown,
      state: unknown,
      targets: ReadonlyArray<ReadonlyArray<string>>,
      given: unknown = before,
      copies: Copying = copying(),
    ): Written => written(owners, before, state, targets, given, copies, guide),
    startedRow: (
      owners: Owners,
      base: unknown,
      list: ReadonlyArray<string>,
      keyField: string,
      row: unknown,
    ): unknown => startedRow(owners, base, list, keyField, row, guide),
    keptRow: (
      owners: Owners,
      base: unknown,
      list: ReadonlyArray<string>,
      keyField: string,
      row: unknown,
    ): void => keptRow(owners, base, list, keyField, row, guide),
  }
}
