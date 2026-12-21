/**
 * A written value held in its page shape, as `Transition.step` holds it: each
 * `Option` rebuilt, each `null` stored as the absence its place admits, a key
 * the struct does not declare left out. A plan that holds a keyed list is
 * held by `holdKeyed` (`loweredRows.ts`), which hands this walk the table's
 * code (`KeyedHolding`); `hold` takes only an `UnkeyedPlan`, so a page that
 * holds no keyed list keeps none of it.
 */
import { ABSENT } from './loweredBase.js'
import { isRefusal, Refusal } from './loweredRefusal.js'
import type { EffectOptions } from './loweredCopy.js'
import { effectOption } from './loweredOption.js'
import { storedPlace } from './loweredPlaces.js'
import { heldOf } from './loweredScreen.js'
import { isTable } from './loweredTable.js'
import { type OptionRead, plainOption } from './plainOption.js'
import {
  create,
  find,
  hasOwn,
  includes,
  isArray,
  listOf,
  ownKeys,
  ownNames,
  protoOf,
  put,
  same as objectIs,
} from './platform.js'
import type { KeyedTable } from './keyedTable.js'

const deleteOwn = Reflect.deleteProperty // at load

/**
 * Where a written value holds plain `Option`s, and `Keyed` lists where `K` is
 * `KeyedPlan`: an `Option`, an `Array`/tuple, a record's `Fields` (including
 * index signatures), a tagged union's `Variants`, a `ByVariant` dispatch
 * against state, or a `Union`.
 */
export type PlanOf<K> =
  | {
      readonly _tag: 'Absence'
      readonly write: 'none' | 'null' | 'omit' | 'undefined' | 'refused'
      readonly forms: ReadonlyArray<'none' | 'null' | 'omitted' | 'undefined'>
      readonly inner?: PlanOf<K> | undefined
    }
  | { readonly _tag: 'Option'; readonly inner?: PlanOf<K> | undefined }
  | K
  | {
      readonly _tag: 'Array'
      readonly elements?: ReadonlyArray<PlanOf<K> | null> | undefined
      readonly rest?: PlanOf<K> | undefined
    }
  | {
      readonly _tag: 'Fields'
      readonly fields: ReadonlyArray<readonly [string, PlanOf<K>]>
      readonly rest?: PlanOf<K> | undefined
      readonly known?: ReadonlyArray<string> | undefined
      /** A key outside `known` is one the struct does not declare: the write leaves it out. */
      readonly closed?: true | undefined
    }
  | {
      readonly _tag: 'Variants'
      readonly tag: string
      readonly members: ReadonlyArray<readonly [unknown, PlanOf<K>]>
    }
  | {
      readonly _tag: 'ByVariant'
      readonly at: ReadonlyArray<string>
      readonly tag: string
      readonly members: ReadonlyArray<readonly [unknown, PlanOf<K>]>
    }
  | { readonly _tag: 'Union'; readonly members: ReadonlyArray<PlanOf<K>> }

/** A keyed list's place in a plan: the field its rows are found by, and the plan of each row. */
export interface KeyedPlan {
  readonly _tag: 'Keyed'
  readonly field: string
  readonly row?: Plan | undefined
}

/** Where a written value holds keyed lists or plain `Option`s, as `writeHolds.ts` plans it and a lowering prints it; `holdKeyed` holds it. */
export type Plan = PlanOf<KeyedPlan>

/** A plan that holds no keyed list anywhere, which `hold` takes. */
export type UnkeyedPlan = PlanOf<never>

/** The walk's step into a part of the written value, which a keyed list's rows take too. */
export type HoldAt = (
  value: unknown,
  plan: Plan,
  previous: unknown,
  state: unknown,
  fresh: boolean,
  absent: boolean,
) => unknown

/** What a hold does at a keyed list, which only `holdKeyed` knows. */
export interface KeyedHolding {
  /** The row of `table` at the list position `segment`, or `ABSENT` where none is. */
  readonly rowAt: (table: KeyedTable, segment: string) => unknown
  /** `value` held as the keyed list `plan` says, each row through `holdAt`. */
  readonly keyed: (
    value: unknown,
    plan: KeyedPlan,
    previous: unknown,
    state: unknown,
    holdAt: HoldAt,
    effect: EffectOptions | undefined,
  ) => unknown
}

/** A keyed list met by `hold`, whose type admits none: a caller outside the types handed it one. */
const unkeyed = (): never => {
  throw new Error('[metakit] hold met a keyed list: a plan that holds one is held by holdKeyed')
}

const isEffectOption = (value: unknown, effect: EffectOptions | undefined): value is object => {
  if (effect === undefined || typeof value !== 'object' || value === null) return false
  const proto: unknown = protoOf(value)
  return proto === effect.someProto || proto === effect.noneProto
}

const readOpt = (value: unknown, effect: EffectOptions | undefined): OptionRead | undefined =>
  isEffectOption(value, effect) ? effectOption(value) : plainOption(value)

const makeNone = (effect: EffectOptions | undefined): unknown =>
  effect !== undefined ? create(effect.noneProto) : { _tag: 'None' }

const makeSome = (kept: unknown, effect: EffectOptions | undefined): unknown => {
  if (effect !== undefined) {
    const out: object = create(effect.someProto)
    put(out, 'value', kept)
    return out
  }
  return { _tag: 'Some', value: kept }
}

/** What `value` holds where it is a page's plain Option (or a host's Effect Option), or `value` itself. */
export const unwrapOpt = (value: unknown, effect?: EffectOptions): unknown => {
  const option = readOpt(value, effect)
  return option === undefined ? value : heldOf('keyed', option)
}

const readSlot = (
  keyed: KeyedHolding | undefined,
  state: unknown,
  path: ReadonlyArray<string>,
): unknown => {
  let current = state
  for (let i = 0; i < path.length; i++) {
    const segment = path[i]!
    if (isTable(current)) {
      current = (keyed ?? unkeyed()).rowAt(current, segment)
      if (current === ABSENT) return ABSENT
      continue
    }
    if (current === null || typeof current !== 'object' || !hasOwn(current, segment)) {
      return ABSENT
    }
    current = (current as Readonly<Record<string, unknown>>)[segment]
  }
  return current
}

const setOwn = (target: Record<string, unknown>, key: string, value: unknown): void => {
  put(target, key, value)
}

/** The site a refusal of a `null` its place cannot hold names, as `absenceShape.nullRefused` names it. */
const nullSite = 'write'

/** A list position, a set element or a keyed row: no key to leave out, so a left-out key refuses. */
export const positioned = (kept: unknown): unknown => {
  if (kept === ABSENT)
    throw new Refusal(
      'ill-typed',
      nullSite,
      'null written at a list position, which has no key to leave out',
    )
  return kept
}

/**
 * What a write of `null` stores where `plan` says the place holds absence: the
 * absence the place holds already where admitted, else what `write` says
 * (`ABSENT` for a key left out). The Effect-free mirror of
 * `absenceShape.heldAbsence`: a second copy of that rule, kept in step with it
 * only by the tests that compare the compiled step with the reference on every
 * small input, not by a direct test of the two functions.
 */
const absenceHeld = (
  plan: Extract<Plan, { readonly _tag: 'Absence' }>,
  previous: unknown,
  hasPrevious: boolean,
  fresh: boolean,
  effect: EffectOptions | undefined,
): unknown => {
  const admits = (form: 'none' | 'null' | 'omitted' | 'undefined') => includes(plan.forms, form)
  // A place of a record or list no earlier one stood for takes the stored form alone (`storedAbsence`).
  if (!hasPrevious) {
    if (!fresh && admits('omitted')) return ABSENT
  } else if (previous === undefined) {
    if (admits('undefined')) return previous
  } else if (previous === null) {
    if (admits('null')) return previous
  } else if (readOpt(previous, effect)?.read === 'none' && admits('none')) return previous
  switch (plan.write) {
    case 'none':
      return makeNone(effect)
    case 'null':
      return null
    case 'omit':
      return ABSENT
    case 'undefined':
      return undefined
    case 'refused':
      throw new Refusal('ill-typed', nullSite, 'null written where the Schema holds no absence')
  }
}

const holdAt = (
  keyed: KeyedHolding | undefined,
  effect: EffectOptions | undefined,
  value: unknown,
  plan: Plan,
  previous: unknown,
  state: unknown,
  fresh: boolean,
  absent: boolean,
): unknown => {
  switch (plan._tag) {
    case 'Absence':
      return value === null
        ? absenceHeld(plan, previous, !absent, fresh, effect)
        : plan.inner === undefined
          ? value
          : holdAt(keyed, effect, value, plan.inner, previous, state, fresh, absent)
    case 'Option': {
      if (value === undefined) return undefined
      const prevOption = readOpt(previous, effect)
      const prevIsOpt = prevOption !== undefined
      const prevInner = prevIsOpt ? heldOf('keyed', prevOption) : undefined
      if (value === null) {
        return prevIsOpt && prevInner === null ? previous : makeNone(effect)
      }
      const valueIsEffect = isEffectOption(value, effect)
      const valueOption = readOpt(value, effect)
      const valueIsOpt = valueOption !== undefined
      const raw = valueIsOpt ? heldOf('keyed', valueOption) : value
      if (raw === null) {
        return prevIsOpt && prevInner === null
          ? previous
          : valueIsOpt && (effect === undefined || valueIsEffect)
            ? value
            : makeNone(effect)
      }
      const kept =
        plan.inner === undefined
          ? raw
          : holdAt(
              keyed,
              effect,
              raw,
              plan.inner,
              prevInner === null ? undefined : prevInner,
              state,
              false,
              false,
            )
      if (prevIsOpt && prevInner !== null && objectIs(prevInner, kept)) return previous
      if (valueIsOpt && objectIs(raw, kept) && (effect === undefined || valueIsEffect)) return value
      return makeSome(kept, effect)
    }
    case 'Keyed':
      return (keyed ?? unkeyed()).keyed(
        value,
        plan,
        previous,
        state,
        (v, p, prev, st, f, a) => holdAt(keyed, effect, v, p, prev, st, f, a),
        effect,
      )
    case 'Array': {
      if (!isArray(value)) return value
      const prevRaw = unwrapOpt(previous, effect)
      const prevArr = isArray(prevRaw) ? prevRaw : undefined
      let next: Array<unknown> | undefined
      for (let i = 0; i < value.length; i++) {
        const slot =
          plan.elements !== undefined && i < plan.elements.length ? plan.elements[i] : plan.rest
        if (slot === undefined || slot === null) continue
        const kept = positioned(
          holdAt(
            keyed,
            effect,
            value[i],
            slot,
            prevArr?.[i],
            state,
            prevArr === undefined,
            prevArr === undefined || i >= prevArr.length,
          ),
        )
        if (objectIs(kept, value[i])) continue
        next ??= listOf(value)
        put(next, i, kept)
      }
      return next ?? value
    }
    case 'Fields': {
      if (
        value === null ||
        typeof value !== 'object' ||
        isArray(value) ||
        isTable(value) ||
        readOpt(value, effect) !== undefined
      ) {
        return value
      }
      const record = value as Readonly<Record<string, unknown>>
      const prevRaw = unwrapOpt(previous, effect)
      const prevRec =
        prevRaw !== null && typeof prevRaw === 'object'
          ? (prevRaw as Readonly<Record<string, unknown>>)
          : undefined
      let next: Record<string, unknown> | undefined
      for (let i = 0; i < plan.fields.length; i++) {
        const entry = plan.fields[i]!
        const field = entry[0]
        if (!hasOwn(record, field)) continue
        const hasField = prevRec !== undefined && hasOwn(prevRec, field)
        const kept = holdAt(
          keyed,
          effect,
          record[field],
          entry[1],
          hasField ? prevRec[field] : undefined,
          state,
          prevRec === undefined,
          !hasField,
        )
        if (objectIs(kept, record[field])) continue
        next ??= { ...record }
        if (kept === ABSENT) deleteOwn(next, field)
        else setOwn(next, field, kept)
      }
      if (plan.rest !== undefined) {
        const keys = ownNames(record)
        for (let i = 0; i < keys.length; i++) {
          const key = keys[i]!
          if (plan.known !== undefined && includes(plan.known, key)) continue
          const hasField = prevRec !== undefined && hasOwn(prevRec, key)
          const kept = holdAt(
            keyed,
            effect,
            record[key],
            plan.rest,
            hasField ? prevRec[key] : undefined,
            state,
            prevRec === undefined,
            !hasField,
          )
          if (objectIs(kept, record[key])) continue
          next ??= { ...record }
          if (kept === ABSENT) deleteOwn(next, key)
          else setOwn(next, key, kept)
        }
      }
      if (plan.closed === true) {
        // A symbol key is never declared here (`Compile` refuses a Schema that declares one).
        const keys = ownKeys(record)
        for (let i = 0; i < keys.length; i++) {
          const key = keys[i]!
          if (typeof key === 'string' && plan.known !== undefined && includes(plan.known, key))
            continue
          next ??= { ...record }
          deleteOwn(next, key)
        }
      }
      return next ?? record
    }
    case 'Variants': {
      if (value === null || typeof value !== 'object' || isArray(value)) return value
      const tag = (value as Readonly<Record<string, unknown>>)[plan.tag]
      const member = find(plan.members, each => objectIs(each[0], tag))
      if (member === undefined) return value
      const prevRaw = unwrapOpt(previous, effect)
      const samePrev =
        prevRaw !== null &&
        typeof prevRaw === 'object' &&
        objectIs((prevRaw as Readonly<Record<string, unknown>>)[plan.tag], tag)
          ? prevRaw
          : undefined
      return holdAt(keyed, effect, value, member[1], samePrev, state, false, false)
    }
    case 'ByVariant': {
      const union = readSlot(keyed, state, plan.at)
      if (
        union === ABSENT ||
        union === null ||
        typeof union !== 'object' ||
        !hasOwn(union, plan.tag)
      ) {
        return value
      }
      const currentTag = (union as Readonly<Record<string, unknown>>)[plan.tag]
      const member = find(plan.members, each => objectIs(each[0], currentTag))
      return member === undefined
        ? value
        : holdAt(keyed, effect, value, member[1], previous, state, fresh, absent)
    }
    case 'Union': {
      for (let i = 0; i < plan.members.length; i++) {
        const next = holdAt(keyed, effect, value, plan.members[i]!, previous, state, fresh, absent)
        if (!objectIs(next, value)) return next
      }
      return value
    }
  }
}

/** `value` held by `plan`, at `target` of `state` where given, with `keyed` for its keyed lists. */
export const holdWith = (
  keyed: KeyedHolding | undefined,
  value: unknown,
  plan: Plan,
  state?: unknown,
  target?: ReadonlyArray<string>,
  effect?: EffectOptions,
): unknown => {
  if (value === ABSENT) return ABSENT
  const hasPrevious = target !== undefined || state !== undefined
  const slot =
    target === undefined ? (state === undefined ? ABSENT : state) : readSlot(keyed, state, target)
  try {
    return holdAt(
      keyed,
      effect,
      value,
      plan,
      slot === ABSENT ? undefined : slot,
      state,
      !hasPrevious,
      slot === ABSENT,
    )
  } catch (error) {
    // A null its place holds no absence for refuses the step as `Invalid` at the write's place.
    if (target === undefined || !isRefusal(error) || error.at !== nullSite) throw error
    throw new Refusal(error.reason, error.at, error.detail, {
      _tag: 'Invalid',
      origin: { _tag: 'Write', target },
      at: storedPlace(state, target),
    })
  }
}

/** `value` with each `Option` and absence of `plan` held in its page shape, as `Transition.step` holds it; a plan holding a keyed list is held by `holdKeyed`. */
export const hold = (
  value: unknown,
  plan: UnkeyedPlan,
  state?: unknown,
  target?: ReadonlyArray<string>,
): unknown => holdWith(undefined, value, plan, state, target)

/** Host-mode `hold` that recognizes plain and Effect `Option`s and constructs Effect `Option`s. */
export const hostHold =
  (effect: EffectOptions) =>
  (value: unknown, plan: UnkeyedPlan, state?: unknown, target?: ReadonlyArray<string>): unknown =>
    holdWith(undefined, value, plan, state, target, effect)

/** Host-mode `toOption` that constructs Effect `Option`s for fresh record and row fields. */
export const hostToOption =
  (effect: EffectOptions) =>
  (value: unknown): unknown =>
    value === null || value === undefined ? makeNone(effect) : makeSome(value, effect)
