/**
 * A written value held in its page shape, as `Transition.step` holds it: each
 * `Option` rebuilt, each `null` stored as the absence its place admits, a key
 * the struct does not declare left out. A plan that holds a keyed list is
 * held by `holdKeyed` (`loweredRows.ts`), which hands this walk the table's
 * code (`KeyedHolding`); `hold` takes only an `UnkeyedPlan`, so a page that
 * holds no keyed list keeps none of it.
 */
import { visitFields } from './storedOrder.js'
import { type Guided, childOf, insideOption, opensOption, variantOf } from './logicalGuide.js'
import { matchesTag } from './portable.js'
import { ABSENT, optionPayload } from './loweredBase.js'
import { isRefusal, Refusal, rowsToHold } from './loweredRefusal.js'
import type { EffectOptions } from './loweredCopy.js'
import { effectOption, optionOf } from './loweredOption.js'
import { storedPlace } from './loweredPlaces.js'
import { heldOf } from './loweredScreen.js'
import { isTable } from './loweredTable.js'
import { type OptionRead, plainOption } from './plainOption.js'
import {
  absenceOver,
  type Before,
  type HoldPhase,
  elementsBefore,
  untouchedRow,
  unchangedList,
  fieldBefore,
  heldBefore,
  NothingStood,
  unsaidAt,
  unsaidSite,
  unsaidSiteAt,
  valueBefore,
} from './placeBefore.js'
import {
  mapMembers,
  create,
  find,
  hasOwn,
  includes,
  isArray,
  ownKeys,
  ownNames,
  protoOf,
  put,
  same as objectIs,
} from './platform.js'
import type { ChoiceData } from './loweredChoice.js'
import type { StoreChosen } from './storeChoice.js'
import type { PortableCheck } from './valueCheck.js'
import type { SelectorShape } from './keySelection.js'
import type { KeyedTable } from './keyedTable.js'

const deleteOwn = Reflect.deleteProperty // at load

/**
 * Where a written value holds plain `Option`s, and `Keyed` lists where `K` is
 * `KeyedPlan`: an `Option`, an `Array`/tuple, a record's `Fields` (including
 * index signatures), a tagged union's `Variants`, a `ByVariant` dispatch
 * against state, or a `Union`.
 */
export type PlanOf<K, S = StoreChosen> =
  | {
      readonly _tag: 'Absence'
      readonly write: 'none' | 'null' | 'omit' | 'undefined' | 'refused' | 'unsaid'
      /** Why a null is refused where the write is `unsaid`: sent with the plan, so no other page holds the words. */
      readonly says?: string | undefined
      readonly forms: ReadonlyArray<'none' | 'null' | 'omitted' | 'undefined'>
      readonly inner?: PlanOf<K, S> | undefined
    }
  | { readonly _tag: 'Option'; readonly inner?: PlanOf<K, S> | undefined }
  | K
  | {
      readonly _tag: 'Array'
      readonly elements?: ReadonlyArray<PlanOf<K, S> | null> | undefined
      readonly rest?: PlanOf<K, S> | undefined
    }
  | {
      readonly _tag: 'Fields'
      readonly fields: ReadonlyArray<readonly [string, PlanOf<K, S>]>
      readonly rest?: PlanOf<K, S> | undefined
      readonly known?: ReadonlyArray<string> | undefined
      /** A key outside `known` is one the struct does not declare: the write leaves it out. */
      readonly closed?: true | undefined
    }
  | {
      readonly _tag: 'Variants'
      readonly tag: string
      readonly members: ReadonlyArray<readonly [unknown, PlanOf<K, S>]>
    }
  | {
      readonly _tag: 'ByVariant'
      readonly at: ReadonlyArray<string>
      readonly tag: string
      readonly members: ReadonlyArray<readonly [unknown, PlanOf<K, S>]>
    }
  | {
      readonly _tag: 'Union'
      readonly members: ReadonlyArray<PlanOf<K, S>>
      /** Which alternative stores a value whose shape does not say it: `plans` holds one for each, null where it stores a value as it is. */
      readonly choice?:
        | { readonly store: S; readonly plans: ReadonlyArray<PlanOf<K, S> | null> }
        | undefined
    }

interface CheckedSelector {
  readonly selector: SelectorShape
  readonly admission: PortableCheck
}

/** A keyed list's place in a plan: the field its rows are found by, and the plan of each row. */
export interface KeyedPlan<
  Field extends string | CheckedSelector = string | CheckedSelector,
  S = StoreChosen,
> {
  readonly _tag: 'Keyed'
  readonly field: Field
  readonly row?: PlanOf<KeyedPlan<Field, S>, S> | undefined
}

/** Where a written value holds keyed lists or plain `Option`s, as `writeHolds.ts` plans it and a lowering prints it; `holdKeyed` holds it. */
export type Plan = PlanOf<KeyedPlan>

/** A plan as a page is sent it: a choice among alternatives is the data `choosing` makes one of. */
export type PrintedPlan = PlanOf<KeyedPlan<string | CheckedSelector, ChoiceData>, ChoiceData>

/** A plan whose keyed lists all use a scalar field, including nested rows. */
export type FieldPlan = PlanOf<KeyedPlan<string>>

/** A plan that holds no keyed list anywhere, which `hold` takes. */
export type UnkeyedPlan = PlanOf<never>

/** The walk's step into a part of the written value, which a keyed list's rows take too. */
export type HoldAt = (value: unknown, plan: Plan, before: Before, state: unknown) => unknown

/** What a hold does at a keyed list, which only `holdKeyed` knows. */
export interface KeyedHolding {
  /** The row of `table` at the list position `segment`, or `ABSENT` where none is. */
  readonly rowAt: (table: KeyedTable, segment: string) => unknown
  /** `value` held as the keyed list `plan` says, each row through `holdAt`. */
  readonly keyed: (
    value: unknown,
    plan: KeyedPlan,
    before: Before,
    state: unknown,
    holdAt: HoldAt,
    effect: EffectOptions | undefined,
    phase: HoldPhase,
  ) => unknown
}

/** A keyed list met by `hold`, whose type admits none: a caller outside the types handed it one. */
const unkeyed = (): never => {
  throw new Error('[metakit] hold met a keyed list: a plan that holds one is held by holdKeyed')
}

// The hold plan decides whether the object is a record, an array or an Option.
// At this point even an undeclared property can be read only as unknown.
const hasFields = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object'

const isEffectOption = (value: unknown, effect: EffectOptions | undefined): boolean => {
  if (effect === undefined || !hasFields(value)) return false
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
    if (!hasFields(current) || !hasOwn(current, segment)) {
      return ABSENT
    }
    current = current[segment]
  }
  return current
}

/** The site a refusal of a `null` its place cannot hold names, as `absenceWrite.invalidWrite` names it. */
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

const isNone = (value: unknown, effect: EffectOptions | undefined): boolean =>
  readOpt(value, effect)?.read === 'none'

/** What a write of `null` stores over what stood at a place of `plan` (`absenceOver`), in the page's shapes. */
const absenceHeld = (
  plan: Extract<Plan, { readonly _tag: 'Absence' }>,
  before: Before,
  effect: EffectOptions | undefined,
): unknown => {
  const { write, forms } = plan
  const stores = absenceOver(
    before,
    write,
    form => includes(forms, form),
    value => isNone(value, effect),
  )
  switch (stores) {
    case 'none':
      return isNone(before, effect) ? before : makeNone(effect)
    case 'null':
      return null
    case 'omit':
      return ABSENT
    case 'undefined':
      return undefined
    case 'refused':
      throw new Refusal('ill-typed', nullSite, 'null written where the Schema holds no absence')
    case 'unsaid':
      throw new Refusal('ill-typed', unsaidSite, plan.says ?? '')
  }
}

/** What `ask` gives, or the refusal it throws. */
const refusedOr = (ask: () => unknown): unknown => {
  try {
    return ask()
  } catch (error) {
    if (isRefusal(error)) return error
    throw error
  }
}

interface Payload {
  readonly option: (value: unknown, plan: Plan & { readonly _tag: 'Option' }) => unknown
  readonly item: (index: number, length: number) => Payload
  readonly fields: (record: Readonly<Record<string, unknown>>) => (field: string) => Payload
}

// Keep guide traversal out of pages that only write already-held children.
const payloadReader = (phase: Guided): Payload => ({
  option(value, plan) {
    if (opensOption(phase)) {
      if (plan.inner === undefined) return value
      const stored = optionOf(value)
      if (stored?.read !== 'some') return value
      const held = payloadParts(stored.held, plan.inner, insideOption(phase))
      return objectIs(held, stored.held) ? value : makeSome(held, undefined)
    }
    const raw = plan.inner === undefined ? value : payloadParts(value, plan.inner, phase)
    return optionPayload(raw)
  },
  item: (i, length) => payloadReader(childOf(phase, `${i}`, () => length)),
  fields(record) {
    const source = variantOf(phase, key => record[key])
    return field => payloadReader(childOf(source, field))
  },
})

/** Protect record payloads in a whole value before the destination stores its Options. */
export const payloadParts = (
  value: unknown,
  plan: Plan,
  from: Guided = { guide: [], at: null },
): unknown =>
  holdAt(payloadReader(from), undefined, undefined, value, plan, NothingStood, undefined)

const holdAt = (
  phase: HoldPhase | Payload,
  keyed: KeyedHolding | undefined,
  effect: EffectOptions | undefined,
  value: unknown,
  plan: Plan,
  before: Before,
  state: unknown,
): unknown => {
  switch (plan._tag) {
    case 'Absence':
      return value === null
        ? absenceHeld(plan, before, effect)
        : plan.inner === undefined
          ? value
          : holdAt(phase, keyed, effect, value, plan.inner, before, state)
    case 'Option': {
      if (typeof phase === 'object') return phase.option(value, plan)
      if (value === undefined) return undefined
      const stood = readOpt(before, effect)
      const none = (): unknown => (stood?.read === 'none' ? before : makeNone(effect))
      if (value === null) return none()
      const given = readOpt(value, effect)
      // A value in the other shape than the state's is built again.
      const asGiven = given !== undefined && (effect === undefined || isEffectOption(value, effect))
      // A none and a Some that holds null read alike, and are two values.
      if (given?.read === 'none') return stood?.read !== 'none' && asGiven ? value : none()
      const raw = given === undefined ? value : heldOf('keyed', given)
      const inner = stood?.read === 'some' ? heldBefore(stood.held) : NothingStood
      const kept =
        plan.inner === undefined || raw === null
          ? raw
          : holdAt(phase, keyed, effect, raw, plan.inner, inner, state)
      if (inner !== NothingStood && objectIs(inner, kept)) return before
      return asGiven && objectIs(raw, kept) ? value : makeSome(kept, effect)
    }
    case 'Keyed':
      if (typeof phase === 'object') {
        const row = plan.row
        return row !== undefined && isArray(value)
          ? mapMembers(value, (item, i) =>
              holdAt(phase.item(i, value.length), keyed, effect, item, row, NothingStood, state),
            )
          : value
      }
      return (keyed ?? unkeyed()).keyed(
        value,
        plan,
        before,
        state,
        (v, p, stood, st) => holdAt(phase, keyed, effect, v, p, stood, st),
        effect,
        phase,
      )
    case 'Array': {
      const rows = rowsToHold(value)
      if (rows === undefined) return value
      if (plan.elements === undefined && plan.rest === undefined) return rows
      const prevRaw = unwrapOpt(valueBefore(before), effect)
      const prevArr = isArray(prevRaw) ? prevRaw : undefined
      const stood = elementsBefore(prevArr)
      const positions = plan.elements?.length ?? 0
      return mapMembers(rows, (item, i) => {
        // A tuple's position is a place of its own; an element past them stood where the list held it.
        const slot = i < positions ? plan.elements?.[i] : plan.rest
        if (slot === undefined || slot === null) return item
        const elementBefore =
          i >= positions
            ? stood(item, i)
            : prevArr !== undefined && i < prevArr.length
              ? heldBefore(prevArr[i])
              : NothingStood
        if (untouchedRow(rows, prevArr, item, elementBefore)) return item
        const at = typeof phase === 'object' ? phase.item(i, rows.length) : phase
        return positioned(holdAt(at, keyed, effect, item, slot, elementBefore, state))
      })
    }
    case 'Fields': {
      if (!hasFields(value) || isArray(value) || isTable(value) || isEffectOption(value, effect)) {
        return value
      }
      const record = value
      const source = typeof phase === 'object' ? phase.fields(record) : phase
      const prevRaw = unwrapOpt(valueBefore(before), effect)
      const prevRec = hasFields(prevRaw) ? prevRaw : undefined
      let next: Record<string, unknown> | undefined
      const holdField = (field: string, slot: Plan): void => {
        const kept = holdAt(
          typeof source === 'function' ? source(field) : source,
          keyed,
          effect,
          record[field],
          slot,
          fieldBefore(prevRec, field),
          state,
        )
        if (objectIs(kept, record[field])) return
        next ??= { ...record }
        if (kept === ABSENT) deleteOwn(next, field)
        else put(next, field, kept)
      }
      const rest = plan.rest
      visitFields(
        record,
        plan.fields,
        holdField,
        rest === undefined ? undefined : ownNames(record),
        key => {
          if (rest !== undefined && (plan.known === undefined || !includes(plan.known, key)))
            holdField(key, rest)
        },
      )
      if (typeof phase !== 'object' && plan.closed === true) {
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
      if (!hasFields(value) || isArray(value)) return value
      const tag = value[plan.tag]
      const member = find(plan.members, each => matchesTag(each[0], tag))
      if (member === undefined) return value
      const prevRaw = unwrapOpt(valueBefore(before), effect)
      const samePrev =
        hasFields(prevRaw) && matchesTag(prevRaw[plan.tag], tag)
          ? heldBefore(prevRaw)
          : NothingStood
      return holdAt(phase, keyed, effect, value, member[1], samePrev, state)
    }
    case 'ByVariant': {
      const union = readSlot(keyed, state, plan.at)
      if (union === ABSENT || !hasFields(union) || !hasOwn(union, plan.tag)) {
        return value
      }
      const currentTag = union[plan.tag]
      const member = find(plan.members, each => matchesTag(each[0], currentTag))
      return member === undefined
        ? value
        : holdAt(phase, keyed, effect, value, member[1], before, state)
    }
    case 'Union': {
      const { choice } = plan
      if (choice !== undefined) {
        if (!hasFields(value)) return value
        const chosen = choice.store(value, at => {
          const each = choice.plans[at]
          // One that cannot store the value says so, and the next is asked.
          return each === null
            ? value
            : refusedOr(() => holdAt(phase, keyed, effect, value, each!, before, state))
        })
        if (isRefusal(chosen)) throw chosen
        return chosen
      }
      for (let i = 0; i < plan.members.length; i++) {
        const next = holdAt(phase, keyed, effect, value, plan.members[i]!, before, state)
        if (!objectIs(next, value)) return next
      }
      return value
    }
  }
}

/** `value` held by `plan`, at `target` of `state` where given, with `keyed` for its keyed lists; `own` where it holds its own forms (a patched list, as `writeHoldRun.beforeWrite` says). */
export const holdWith = (
  keyed: KeyedHolding | undefined,
  value: unknown,
  plan: Plan,
  state?: unknown,
  target?: ReadonlyArray<string>,
  own?: boolean,
  effect?: EffectOptions,
  phase: HoldPhase = 'place',
): unknown => {
  if (value === ABSENT) return ABSENT
  const before =
    own === true
      ? heldBefore(value)
      : target !== undefined
        ? heldBefore(readSlot(keyed, state, target))
        : state === undefined
          ? NothingStood
          : heldBefore(state)
  if (target !== undefined && !own && unchangedList(value, valueBefore(before))) return value
  try {
    return holdAt(phase, keyed, effect, value, plan, before, state)
  } catch (error) {
    // A null its place holds no absence for refuses the step as `Invalid` at the write's place.
    if (target === undefined || !isRefusal(error)) throw error
    if (error.at === unsaidSite)
      throw new Refusal(error.reason, unsaidSiteAt(target), unsaidAt(target, error.detail))
    if (error.at !== nullSite) throw error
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
  own?: boolean,
  phase?: HoldPhase,
): unknown => holdWith(undefined, value, plan, state, target, own, undefined, phase)

/** Host-mode `hold` that recognizes plain and Effect `Option`s and constructs Effect `Option`s. */
export const hostHold =
  (effect: EffectOptions) =>
  (
    value: unknown,
    plan: UnkeyedPlan,
    state?: unknown,
    target?: ReadonlyArray<string>,
    own?: boolean,
    phase?: HoldPhase,
  ): unknown =>
    holdWith(undefined, value, plan, state, target, own, effect, phase)

/** Host-mode `toOption` that constructs Effect `Option`s for fresh record and row fields. */
export const hostToOption =
  (effect: EffectOptions) =>
  (value: unknown): unknown =>
    value === null || value === undefined ? makeNone(effect) : makeSome(value, effect)
