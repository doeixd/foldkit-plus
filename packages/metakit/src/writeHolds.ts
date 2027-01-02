/**
 * The single Schema-driven hold plan (`HoldPlan`) and its runtime executor
 * (`applyHoldPlan`). Rebuilds `Option`, keyed lists
 * (`Arr.keyed`, `Key.by`), declared sets (`Sets.of`), tuples, arrays, structs,
 * unions, and shared union fields after a write without reading any Schema at
 * step time (but a union's `beside` tests, built from it at definition time)
 * and without importing keyed-list, key-codec, or set modules.
 */
import { isObject } from './stateCopyMarks.js'
import { matchesTag } from './portable.js'
import { Data, Option } from 'effect'
import type { SchemaAST } from 'effect'
import { isEffectOption } from './effectValue.js'
import {
  absenceKinds,
  heldAbsence,
  leftOut,
  invalidWrite,
  storedInside,
  type AbsenceForms,
  type AbsentWrite,
  type OptionBeside,
} from './absenceWrite.js'
import { visitFields } from './storedOrder.js'
import type { DeclaredKeys } from './holdPlanParts.js'
import type { StoreChosen } from './storeChoice.js'
import * as Node from './node.js'
import { indexRefused, isPart, isTable, listRows, readerOf } from './loweredTable.js'
import { sameData } from './sameData.js'
import { type HeldList, isHeldList, readable, readAt } from './pathStore.js'
import {
  type Before,
  type HoldPhase,
  elementsBefore,
  untouchedRow,
  fieldBefore,
  heldBefore,
  KeyLeftOut,
  NothingStood,
  projectKeyFields,
  valueBefore,
} from './placeBefore.js'
import {
  append,
  mapMembers,
  facts,
  type Facts,
  hasOwn,
  isArray,
  ownKeys,
  put,
  setItems,
} from './platform.js'
import type { VariantTag } from './transitionShape.js'
import { holdOuter, rowsToHold, type WriteHolds } from './writeHoldRun.js'

export type { WriteHolds } from './writeHoldRun.js'

/** What a term makes of a list no key can tell apart is the list, where a place refuses it. */
const isTerm = (phase: Execution): boolean => phase === 'term'

export const receiverOnly = (): never => {
  throw new Node.Refusal({
    reason: 'unsupported',
    at: 'receiver',
    detail: 'a recursive receiver plan is local to its receiver',
  })
}

type Execution =
  | HoldPhase
  | {
      readonly links: ReadonlyMap<SchemaAST.AST, HoldPlan | undefined>
      readonly held: Facts<HoldPlan, Facts<object, unknown>>
    }

/**
 * Recursive Schema-driven plan for rebuilding held runtime values (`Option`,
 * `Arr.keyed` / `Key.by`, `Sets.of`, tuples, arrays, structs, unions, and
 * shared union fields with differing Schemas) after a write. Computed once per
 * Schema at definition time; never imports keyed-list, key-codec, or set
 * modules (each declaration carries its own constructor on its annotation).
 * `Absence` says what a write of `null` stores at a place (`absentWriteOf`: a
 * none, a null, the key left out, an undefined, or a refusal), the rest of the
 * plan applying to any other value.
 */
export type HoldPlan = Data.TaggedEnum<{
  /**
   * The plan of a place inside one of its own Schema, `of`: a write's own names the plan it goes back
   * to, a receiver's is found among its links. What a plan holds, asked over the whole plan, is
   * settled by the plan it stands in.
   */
  Recur: {
    readonly of: SchemaAST.AST
    readonly body?: (() => Option.Option<HoldPlan>) | undefined
  }
  Absence: {
    readonly write: AbsentWrite
    readonly forms: AbsenceForms
    readonly inner: Option.Option<HoldPlan>
  }
  Option: {
    readonly inner: Option.Option<HoldPlan>
    /** A member of a union beside others: a value that is no `Option` is held as `beside` chooses. */
    readonly onlyIfOption?: boolean | undefined
    /**
     * The tests choosing where such a value is stored (`storedInside`), read
     * from the union's Schema.
     */
    readonly beside?: OptionBeside | undefined
  }
  Keyed: {
    readonly field: string
    readonly structured?: boolean | undefined
    readonly structuredRef?: unknown
    readonly keyed: (rows: ReadonlyArray<unknown>) => unknown
    readonly row: Option.Option<HoldPlan>
    readonly fallbackOnIllTyped?: boolean | undefined
  }
  Set: {
    readonly hold: (value: unknown, previous?: unknown) => unknown
    readonly element: Option.Option<HoldPlan>
  }
  Array: {
    readonly elements: ReadonlyArray<Option.Option<HoldPlan>>
    readonly rest: Option.Option<HoldPlan>
  }
  Fields: {
    readonly fields: ReadonlyArray<readonly [string | symbol, HoldPlan]>
    /** The plans of the keys outside `known`, by the index signatures each falls under. */
    readonly rest: RestPlans
    readonly known: DeclaredKeys
    /**
     * A whole replacement retains every named field and every key under
     * an index signature. When neither declaration applies, the
     * write leaves it out, so no undeclared key enters committed state. Rows
     * a relation attaches to a row (`Relation.withRows`, under the relation's
     * symbol or its `<name` segment) are such keys: they are handed to a read,
     * never stored in the row.
     */
    readonly closed: boolean
  }
  Variants: {
    readonly tag: string
    readonly members: ReadonlyArray<readonly [VariantTag, HoldPlan]>
  }
  ByVariant: {
    readonly at: ReadonlyArray<string>
    readonly tag: string
    readonly members: ReadonlyArray<readonly [VariantTag, HoldPlan]>
  }
  Union: {
    readonly members: ReadonlyArray<HoldPlan>
    /** Which alternative stores a value whose shape does not say it; without it the first plan to change the value does. */
    readonly choice?: UnionChoice | undefined
  }
}>

interface UnionChoice {
  /** The union it chooses in: two plans of one union agree (`agreedHoldPlan`). */
  readonly of: SchemaAST.AST
  /** The plan of each alternative, none where it stores a value as it is. */
  readonly plans: ReadonlyArray<Option.Option<HoldPlan>>
  /** What the shape of a value alone settles, for one that says no more: a text of a write, where a list may be of two alternatives. */
  readonly byShape: Option.Option<HoldPlan>
  /** The alternatives, in the order of `plans`. */
  readonly alternatives: ReadonlyArray<SchemaAST.AST>
  /** Whether what stands at the place is of each, in the order of `plans`. */
  readonly takes: ReadonlyArray<(stood: unknown) => boolean>
  readonly store: StoreChosen
}

export const HoldPlan = /* @__PURE__ */ Data.taggedEnum<HoldPlan>()

/** Which text keys fall under an index signature, by its own Schema. */
export interface KeyTest {
  /** The keys as text, a template literal as it is written: `o_${string}`. */
  readonly name: string
  readonly takes: (key: string | symbol) => boolean
  /** The key's Schema, where a check on it is not part of `name`. */
  readonly checked: Option.Option<SchemaAST.AST>
}

/** The plan of the keys under one index signature; every key where `keys` is none (a plain string key). */
interface RestPlan {
  readonly keys: Option.Option<KeyTest>
  readonly plan: Option.Option<HoldPlan>
}

/** The plans of a record's undeclared keys (`writeHoldsShape.restOf`). */
export interface RestPlans {
  /** A writer keeps every declaration, including those that need no conversion. */
  readonly signatures: ReadonlyArray<RestPlan>
  /** Undefined outside every declaration, none for a declared value needing no conversion. */
  readonly at: (key: string | symbol) => Option.Option<HoldPlan> | Node.Refusal | undefined
}

/** Search the native plan, including fields with no portable description. Recursive links point back to a plan already visited. */
export const someHold = (plan: HoldPlan, matches: (part: HoldPlan) => boolean): boolean => {
  const visit = (part: HoldPlan): boolean =>
    matches(part) ||
    HoldPlan.$match(part, {
      Keyed: ({ row }) => Option.exists(row, visit),
      Set: ({ element }) => Option.exists(element, visit),
      Absence: ({ inner }) => Option.exists(inner, visit),
      Option: ({ inner }) => Option.exists(inner, visit),
      Array: ({ elements, rest }) =>
        elements.some(el => Option.exists(el, visit)) || Option.exists(rest, visit),
      Fields: ({ fields, rest }) =>
        fields.some(([, inner]) => visit(inner)) ||
        rest.signatures.some(({ plan }) => Option.exists(plan, visit)),
      Variants: ({ members }) => members.some(([, inner]) => visit(inner)),
      ByVariant: ({ members }) => members.some(([, inner]) => visit(inner)),
      Recur: () => false,
      Union: ({ members }) => members.some(visit),
    })
  return visit(plan)
}

/** Whether `plan` contains any `Keyed` list or declared `Sets.of` anywhere inside it. */
export const containsKeyedOrSet = (plan: HoldPlan): boolean =>
  someHold(plan, part => HoldPlan.$is('Keyed')(part) || HoldPlan.$is('Set')(part))

const mapPlanEntry =
  <B>(transform: (plan: HoldPlan) => B) =>
  <A>([key, inner]: readonly [A, HoldPlan]) =>
    [key, transform(inner)] as const

/** Shift every `ByVariant.at` inside `original` by `prefix` when lifting without an outer state Schema. */
const shiftHoldPlan = (original: HoldPlan, prefix: ReadonlyArray<string>): HoldPlan => {
  const optional = (inner: Option.Option<HoldPlan>) => Option.map(inner, shift)
  const shift = (plan: HoldPlan): HoldPlan =>
    HoldPlan.$match(plan, {
      Absence: entry =>
        HoldPlan.Absence({
          ...entry,
          inner: optional(entry.inner),
        }),
      Option: entry =>
        HoldPlan.Option({
          ...entry,
          inner: optional(entry.inner),
        }),
      Keyed: entry => HoldPlan.Keyed({ ...entry, row: optional(entry.row) }),
      Set: entry =>
        HoldPlan.Set({
          ...entry,
          element: optional(entry.element),
        }),
      Array: ({ elements, rest }) =>
        HoldPlan.Array({
          elements: elements.map(optional),
          rest: optional(rest),
        }),
      Fields: ({ fields, rest, known, closed }) =>
        HoldPlan.Fields({
          fields: fields.map(pair),
          rest: {
            signatures: rest.signatures.map(({ keys, plan: inner }) => ({
              keys,
              plan: optional(inner),
            })),
            at: key => {
              const found = rest.at(key)
              return found === undefined || Node.isRefusal(found) ? found : optional(found)
            },
          },
          known,
          closed,
        }),
      Variants: ({ tag, members }) =>
        HoldPlan.Variants({
          tag,
          members: members.map(pair),
        }),
      ByVariant: ({ at, tag, members }) =>
        HoldPlan.ByVariant({
          at: [...prefix, ...at],
          tag,
          members: members.map(pair),
        }),
      Recur: () => plan,
      Union: ({ members, choice }) =>
        HoldPlan.Union({
          members: members.map(shift),
          choice: choice && {
            ...choice,
            byShape: optional(choice.byShape),
            plans: choice.plans.map(optional),
          },
        }),
    })
  const pair = mapPlanEntry(shift)
  return shift(original)
}

const applyOptionPlan = (
  value: unknown,
  inner: Option.Option<HoldPlan>,
  onlyIfOption: boolean | undefined,
  beside: OptionBeside | undefined,
  before: Before,
  state: unknown,
  phase: Execution,
): unknown => {
  const previous = valueBefore(before)
  const held = isEffectOption(previous) ? previous : undefined
  const keptOf = (raw: unknown): unknown =>
    Option.isSome(inner)
      ? applyHoldPlan(
          raw,
          inner.value,
          held !== undefined && Option.isSome(held) ? heldBefore(held.value) : NothingStood,
          state,
          phase,
        )
      : raw
  const some = (kept: unknown): unknown =>
    held !== undefined && Option.isSome(held) && Object.is(held.value, kept)
      ? held
      : Option.some(kept)
  if (isEffectOption(value)) {
    // A none and a Some that holds null read alike, and are two values.
    if (Option.isNone(value)) return held !== undefined && Option.isNone(held) ? held : value
    const kept = value.value === null ? null : keptOf(value.value)
    if (Node.isRefusal(kept)) return kept
    const stored = some(kept)
    return stored !== held && Object.is(value.value, kept) ? value : stored
  }
  if (value === undefined) return undefined
  if (onlyIfOption === true) {
    // A member of a union beside others: stored in the `Option` where `beside` chooses it.
    if (beside === undefined || value === null) return value
    const kept = keptOf(value)
    return Node.isRefusal(kept) || !storedInside(beside, value, kept, held !== undefined)
      ? value
      : some(kept)
  }
  if (value === null) return held !== undefined && Option.isNone(held) ? held : Option.none()
  const kept = keptOf(value)
  return Node.isRefusal(kept) ? kept : some(kept)
}

const applySetPlan = (
  value: unknown,
  setHold: (value: unknown, previous?: unknown) => unknown,
  elementPlan: Option.Option<HoldPlan>,
  before: Before,
  state: unknown,
  phase: Execution,
): unknown => {
  const source = value instanceof Set ? value : rowsToHold(value)
  if (Node.isRefusal(source)) return source
  if (source === undefined) return value
  const previous = valueBefore(before)
  if (Option.isNone(elementPlan)) return setHold(source, previous)
  const items = source instanceof Set ? setItems(source) : source
  const earlier = readable(previous)
  const stood = elementsBefore(
    earlier instanceof Set ? setItems(earlier) : isArray(earlier) ? earlier : undefined,
  )
  const next = eachHeld(items, (item, at) =>
    applyHoldPlan(item, elementPlan.value, stood(item, at), state, phase),
  )
  return Node.isRefusal(next) ? next : setHold(next === items ? source : next, previous)
}

/** `items` with each held by `hold`, or the first refusal; `items` itself where none is held as another. */
const eachHeld = <Items extends ArrayLike<unknown>>(
  items: Items,
  hold: (item: unknown, at: number) => unknown,
): Items | ReadonlyArray<unknown> | Node.Refusal => {
  return mapMembers(items, (item, at) => positioned(hold(item, at)), Node.isRefusal)
}

const noneOrRowLocal = (plan: Option.Option<HoldPlan>): boolean =>
  Option.isNone(plan) || rowLocal(plan.value)

/**
 * Whether `plan` rebuilds no held form and stores no absence: it refuses a
 * `null` where its place holds no absence, leaves out a key its Schema does
 * not declare, and otherwise gives a value back as it is. A list whose rows
 * hold such a plan need not be walked whole on a write: a row the write kept
 * was held when it was written, so only the rows the write changed are run.
 */
export const rowLocal = (plan: HoldPlan): boolean =>
  HoldPlan.$match(plan, {
    Absence: ({ write, inner }) => write === 'refused' && noneOrRowLocal(inner),
    Fields: ({ fields, rest }) =>
      fields.every(([, inner]) => rowLocal(inner)) &&
      rest.signatures.every(({ plan }) => noneOrRowLocal(plan)),
    Array: ({ elements, rest }) => elements.every(noneOrRowLocal) && noneOrRowLocal(rest),
    Option: () => false,
    Keyed: () => false,
    Set: () => false,
    Variants: () => false,
    ByVariant: () => false,
    Recur: () => false,
    Union: () => false,
  })

/**
 * The rows `value` holds that `previous` did not, where both are lists the
 * table module made and it can tell (`TableReader.since`); undefined
 * otherwise, so the caller reads every row.
 */
const changedRows = (
  value: unknown,
  previous: unknown,
): ArrayLike<readonly [unknown, unknown]> | undefined => {
  const reader = readerOf(value)
  const earlier = readable(previous)
  return reader === undefined ||
    !isTable(value) ||
    !isTable(earlier) ||
    readerOf(earlier) === undefined
    ? undefined
    : reader.since(value, earlier)
}

/** The row `list` holds under the key of a row: what stood where that row is written. */
const rowIn = (list: HeldList, hold: (fields: object) => unknown) => {
  const project =
    list.structured === undefined ? undefined : projectKeyFields(list.structured.fields)
  return (row: unknown): Before => {
    if (!isObject(row)) return NothingStood
    const candidate = project === undefined ? row : project(row, hold)
    if (candidate === undefined) return NothingStood
    const key =
      list.structured !== undefined
        ? Option.fromUndefinedOr(list.structured.encode(list.structured.read(candidate)))
        : hasOwn(row, list.keyField)
          ? list.keyOf((row as Readonly<Record<string, unknown>>)[list.keyField])
          : Option.none()
    const held = Option.flatMap(key, each => list.get(each))
    return Option.isSome(held) ? heldBefore(held.value) : NothingStood
  }
}

const applyKeyedPlan = (
  value: unknown,
  field: string,
  structuredRef: unknown,
  keyed: (rows: ReadonlyArray<unknown>) => unknown,
  rowPlan: Option.Option<HoldPlan>,
  fallbackOnIllTyped: boolean | undefined,
  before: Before,
  state: unknown,
  phase: Execution,
): unknown => {
  const previous = valueBefore(before)
  const alreadyKeyed =
    isHeldList(value) && value.keyField === field && value.structured === structuredRef
  // Fast O(1) path: a matching HeldList whose rows carry no nested held forms needs no scan.
  if (alreadyKeyed && Option.isNone(rowPlan)) return value
  // A row-local plan runs only at the rows the write changed, where the list can tell which those
  // are; the list is given back unless one of them comes back other than it went in.
  if (alreadyKeyed && Option.isSome(rowPlan) && rowLocal(rowPlan.value)) {
    const fresh = changedRows(value, previous)
    if (fresh !== undefined) {
      let rowsKept = true
      for (let at = 0; at < fresh.length && rowsKept; at++) {
        const row = fresh[at]![1]
        const kept = positioned(applyHoldPlan(row, rowPlan.value, NothingStood, state, phase))
        if (Node.isRefusal(kept)) return kept
        rowsKept = Object.is(kept, row)
      }
      if (rowsKept) return value
    }
  }

  // A row stood where the list held one of its key, wherever either stands.
  const holdRows = (rows: ReadonlyArray<unknown>): ReadonlyArray<unknown> | Node.Refusal => {
    if (Option.isNone(rowPlan)) return rows
    const earlier = readable(previous)
    const matches =
      isHeldList(earlier) && earlier.keyField === field && earlier.structured === structuredRef
    const prior = matches || isPart(earlier) ? undefined : listRows(earlier)
    const held = prior === undefined ? earlier : keyed(prior)
    const rowBefore =
      (matches || prior !== undefined) && isHeldList(held)
        ? rowIn(held, fields => {
            const projected = applyHoldPlan(fields, rowPlan.value, NothingStood, state, phase)
            return Node.isRefusal(projected) ? undefined : projected
          })
        : () => NothingStood
    return eachHeld(rows, row => {
      const stood = rowBefore(row)
      return earlier !== value && stood !== NothingStood && Object.is(valueBefore(stood), row)
        ? row
        : applyHoldPlan(row, rowPlan.value, stood, state, phase)
    })
  }

  if (alreadyKeyed) {
    const rows = value.toArray()
    const held = holdRows(rows)
    if (Node.isRefusal(held)) return held
    if (held === rows) return value
    const rebuilt = value.rebuild(held)
    if (isTerm(phase) && !isPart(value) && Node.isRefusal(rebuilt) && indexRefused(rebuilt))
      return held
    return rebuilt
  }
  if (isPart(value)) {
    // Built again under the declared key it would read as every row there is.
    return new Node.Refusal({
      reason: 'unsupported',
      at: 'path',
      detail: 'a list held in part, keyed by another declaration than its place',
    })
  }
  const source = listRows(value)
  if (source === undefined) return value
  const held = holdRows(source)
  if (Node.isRefusal(held)) return held
  const built = keyed(held)
  if (isTerm(phase) && Node.isRefusal(built) && indexRefused(built)) return held
  if (fallbackOnIllTyped === true && Node.isRefusal(built) && built.reason === 'ill-typed') {
    return value
  }
  return built
}

const applyArrayPlan = (
  value: unknown,
  elements: ReadonlyArray<Option.Option<HoldPlan>>,
  rest: Option.Option<HoldPlan>,
  before: Before,
  state: unknown,
  phase: Execution,
): unknown => {
  const rows = rowsToHold(value)
  if (rows === undefined) return value
  if (Node.isRefusal(rows) || (elements.length === 0 && Option.isNone(rest))) return rows
  const previous = readable(valueBefore(before))
  const earlier = isArray(previous) ? previous : undefined
  const stood = elementsBefore(earlier)
  return eachHeld(rows, (item, at) => {
    // A tuple's position is a place of its own; an element past them stood where the list held it.
    const positional = at < elements.length
    const slot = positional ? elements[at]! : rest
    if (Option.isNone(slot)) return item
    const itemBefore = !positional
      ? stood(item, at)
      : earlier !== undefined && at < earlier.length
        ? heldBefore(earlier[at])
        : NothingStood
    return untouchedRow(rows, earlier, item, itemBefore)
      ? item
      : applyHoldPlan(item, slot.value, itemBefore, state, phase)
  })
}

const applyFieldsPlan = (
  value: unknown,
  fields: ReadonlyArray<readonly [string | symbol, HoldPlan]>,
  rest: RestPlans,
  known: DeclaredKeys,
  closed: boolean,
  before: Before,
  state: unknown,
  phase: Execution,
): unknown => {
  if (
    !isObject(value) ||
    isArray(value) ||
    isHeldList(value) ||
    value instanceof Set ||
    isEffectOption(value)
  ) {
    return value
  }
  const record = value as Readonly<Record<PropertyKey, unknown>>
  const prevRaw = readable(valueBefore(before))
  const prevRec = isObject(prevRaw)
    ? (prevRaw as Readonly<Record<PropertyKey, unknown>>)
    : undefined
  let next: Record<PropertyKey, unknown> | undefined
  const place = (field: PropertyKey, inner: HoldPlan): Node.Refusal | undefined => {
    const stood = fieldBefore(prevRec, field)
    if (
      prevRec !== record &&
      stood !== KeyLeftOut &&
      stood !== NothingStood &&
      Object.is(stood, record[field])
    )
      return
    const kept = applyHoldPlan(record[field], inner, stood, state, phase)
    if (Node.isRefusal(kept)) return kept
    if (Object.is(kept, record[field])) return
    next ??= { ...record }
    if (kept === leftOut) Reflect.deleteProperty(next, field)
    else put(next, field, kept)
  }
  let keys: Array<string | symbol> | undefined
  const omit = (key: string | symbol) => {
    next ??= { ...record }
    Reflect.deleteProperty(next, key)
  }
  if (closed || rest.signatures.length > 0) {
    for (const key of ownKeys(record)) {
      if (known.has(key)) continue
      if (rest.signatures.length === 0) omit(key)
      else append((keys ??= []), key)
    }
  }
  // Text keys have priority. For symbols only a unanimous failure can
  // identify a more specific cause than an invalid record.
  let failure: Node.Refusal | undefined
  const report = (key: PropertyKey, issue: Node.Refusal | undefined) => {
    if (issue === undefined || typeof key !== 'symbol') return issue
    if (failure === undefined) failure = issue
    else if (
      failure.reason !== issue.reason ||
      failure.at !== issue.at ||
      failure.detail !== issue.detail
    )
      return invalidWrite('conflicting failures in symbol fields')
  }
  const named = (key: string | symbol, inner: HoldPlan) => report(key, place(key, inner))
  const refused = visitFields(record, fields, named, keys, key => {
    const plan = rest.at(key)
    if (Node.isRefusal(plan)) return report(key, plan)
    if (plan === undefined) {
      if (closed) omit(key)
      return
    }
    if (Option.isSome(plan)) return named(key, plan.value)
  })
  return refused ?? failure ?? next ?? record
}

/** What a list position, a set element or a keyed row holds of `kept`: no key to leave out, so a left-out key refuses. */
const positioned = (kept: unknown): unknown =>
  kept === leftOut
    ? invalidWrite('null written at a list position, which has no key to leave out')
    : kept

/**
 * Execute `plan` on a written `value` over what stood at its place
 * (`before`), preserving no-op reference identity against it. Gives
 * `leftOut` where the place's key is to be left out (`Absence`).
 */
export const applyHoldPlan = (
  value: unknown,
  plan: HoldPlan,
  before: Before,
  state?: unknown,
  phase: Execution = 'place',
): unknown => {
  // A receiver starts from one isolated acyclic snapshot. The same child
  // may occur at many positions, including under different declarations.
  if (typeof phase === 'string' || !isObject(value) || before !== NothingStood)
    return holdAt(value, plan, before, state, phase)
  let held = phase.held.get(plan)
  if (held === undefined) {
    held = facts()
    phase.held.set(plan, held)
  }
  const prior = held.get(value)
  if (prior !== undefined) return prior
  const result = holdAt(value, plan, before, state, phase)
  held.set(value, result)
  return result
}

const holdAt = (
  value: unknown,
  plan: HoldPlan,
  before: Before,
  state: unknown,
  phase: Execution,
): unknown =>
  HoldPlan.$match(plan, {
    Absence: ({ write, forms, inner }) =>
      value === null
        ? heldAbsence(forms, write, before)
        : Option.isSome(inner)
          ? applyHoldPlan(value, inner.value, before, state, phase)
          : value,
    Option: ({ inner, onlyIfOption, beside }) =>
      applyOptionPlan(value, inner, onlyIfOption, beside, before, state, phase),
    Keyed: ({ field, structuredRef, keyed, row, fallbackOnIllTyped }) =>
      applyKeyedPlan(
        value,
        field,
        structuredRef,
        keyed,
        row,
        fallbackOnIllTyped,
        before,
        state,
        phase,
      ),
    Set: ({ hold: setHold, element }) =>
      applySetPlan(value, setHold, element, before, state, phase),
    Array: ({ elements, rest }) => applyArrayPlan(value, elements, rest, before, state, phase),
    Fields: ({ fields, rest, known, closed }) =>
      applyFieldsPlan(value, fields, rest, known, closed, before, state, phase),
    Variants: ({ tag, members }) => {
      if (!isObject(value) || isArray(value)) return value
      const currentTag = (value as Readonly<Record<string, unknown>>)[tag]
      const matched = members.find(([each]) => matchesTag(each, currentTag))
      if (matched === undefined) return value
      const prevRaw = readable(valueBefore(before))
      const samePrev =
        isObject(prevRaw) &&
        matchesTag((prevRaw as Readonly<Record<string, unknown>>)[tag], currentTag)
          ? heldBefore(prevRaw)
          : NothingStood
      return applyHoldPlan(value, matched[1], samePrev, state, phase)
    },
    ByVariant: ({ at, tag, members }) => {
      const holder = readAt(at, state)
      if (Option.isNone(holder)) return value
      const union = holder.value
      if (!isObject(union) || !hasOwn(union, tag)) return value
      const currentTag = (union as Readonly<Record<string, unknown>>)[tag]
      const matched = members.find(([each]) => matchesTag(each, currentTag))
      return matched === undefined ? value : applyHoldPlan(value, matched[1], before, state, phase)
    },
    Recur: ({ of, body: goesTo }) => {
      const linked = typeof phase === 'object' && 'links' in phase ? phase.links.get(of) : undefined
      if (linked === undefined && goesTo !== undefined)
        return Option.match(goesTo(), {
          onNone: () => value,
          onSome: plan => applyHoldPlan(value, plan, before, state, phase),
        })
      const body = linked
      return body === undefined
        ? new Node.Refusal({
            reason: 'unsupported',
            at: 'receiver',
            detail: 'unbound recursive reference',
          })
        : applyHoldPlan(value, body, before, state, phase)
    },
    Union: ({ members, choice }) => {
      if (choice !== undefined)
        return isObject(value)
          ? choice.store(value, at => {
              const each = choice.plans[at]!
              return Option.isSome(each)
                ? applyHoldPlan(
                    value,
                    each.value,
                    // What stood as another alternative holds no field as this one does.
                    choice.takes[at]?.(valueBefore(before)) === true ? before : NothingStood,
                    state,
                    phase,
                  )
                : value
            })
          : value
      for (const member of members) {
        const next = applyHoldPlan(value, member, before, state, phase)
        if (Node.isRefusal(next) || !Object.is(next, value)) return next
      }
      return value
    },
  })

/** Whether the place `plan` is of holds an `Option`, alone or as a member of a union. */
export const planHoldsOption = (plan: HoldPlan): boolean =>
  HoldPlan.$match(plan, {
    Option: () => true,
    Absence: ({ inner }) => Option.exists(inner, planHoldsOption),
    Recur: ({ body }) => body !== undefined && Option.exists(body(), planHoldsOption),
    Union: ({ members }) => members.some(planHoldsOption),
    Keyed: () => false,
    Set: () => false,
    Array: () => false,
    Fields: () => false,
    Variants: () => false,
    ByVariant: () => false,
  })

/** Build a `WriteHolds` closure around `plan`. */
export const makeWriteHolds = (
  plan: HoldPlan,
  place: Option.Option<SchemaAST.AST>,
): WriteHolds => ({
  place,
  held: plan,
  holdsOption: planHoldsOption(plan),
  choosesForm: !rowLocal(plan),
  hold: (value, before, state) => applyHoldPlan(value, plan, before, state),
})

/** Only an unbound lift has an outer storage slot that the shifted plan cannot see. */
export const shiftHolds = (
  holds: WriteHolds | undefined,
  prefix: ReadonlyArray<string>,
  outerSlot: boolean,
): WriteHolds | undefined => {
  if (holds === undefined || prefix.length === 0) return holds
  const shifted = makeWriteHolds(shiftHoldPlan(holds.held, prefix), holds.place)
  if (!outerSlot || shifted.holdsOption) return shifted
  return {
    ...shifted,
    hold: (value, before, state) => holdOuter(shifted.hold(value, before, state), before),
  }
}

/** Canonical JSON-portable description of a `HoldPlan`, for `Node.key`, `Artifact.fingerprint`, and wire round-trip. */
export type HoldPlanDescriptor =
  | {
      readonly _tag: 'Absence'
      readonly write: AbsentWrite
      readonly forms: ReadonlyArray<keyof AbsenceForms>
      readonly inner: HoldPlanDescriptor | null
    }
  | {
      readonly _tag: 'Option'
      readonly inner: HoldPlanDescriptor | null
      readonly onlyIfOption?: true | undefined
    }
  | {
      readonly _tag: 'Keyed'
      readonly field: string
      readonly structured: boolean
      readonly row: HoldPlanDescriptor | null
      readonly fallbackOnIllTyped?: true | undefined
    }
  | { readonly _tag: 'Set'; readonly element: HoldPlanDescriptor | null }
  | {
      readonly _tag: 'Array'
      readonly elements: ReadonlyArray<HoldPlanDescriptor | null>
      readonly rest: HoldPlanDescriptor | null
    }
  | {
      readonly _tag: 'Fields'
      readonly fields: ReadonlyArray<readonly [string, HoldPlanDescriptor]>
      /** One plan of every undeclared key, or a plan for each index signature by the name of its keys. */
      readonly rest: HoldPlanDescriptor | null | ReadonlyArray<RestDescriptor>
      readonly known: ReadonlyArray<string>
      readonly closed?: true | undefined
    }
  | {
      readonly _tag: 'Variants'
      readonly tag: string
      readonly members: ReadonlyArray<readonly [VariantTag, HoldPlanDescriptor]>
    }
  | {
      readonly _tag: 'ByVariant'
      readonly at: ReadonlyArray<string>
      readonly tag: string
      readonly members: ReadonlyArray<readonly [VariantTag, HoldPlanDescriptor]>
    }
  | { readonly _tag: 'Union'; readonly members: ReadonlyArray<HoldPlanDescriptor> }
  | { readonly _tag: 'Recur' }

/** One index signature's plan: `keys` is null where every key falls under it. */
type RestDescriptor = {
  readonly keys: string | null
  readonly plan: HoldPlanDescriptor | null
}

/** The one plan every undeclared key is held by; none where there is none, or a key chooses. */
export const planOfEvery = ({ signatures }: RestPlans): Option.Option<HoldPlan> =>
  signatures.length === 1 && Option.isNone(signatures[0]!.keys)
    ? signatures[0]!.plan
    : Option.none()

const describeRest = (
  rest: RestPlans,
  live: Array<unknown>,
): HoldPlanDescriptor | null | ReadonlyArray<RestDescriptor> => {
  const every = planOfEvery(rest)
  if (Option.isSome(every)) return describeHoldPlan(every.value, live)
  return rest.signatures.length === 0
    ? null
    : rest.signatures.map(({ keys, plan }) => {
        live.push(Option.isSome(keys) ? Option.getOrUndefined(keys.value.checked) : undefined)
        return {
          keys: Option.isSome(keys) ? keys.value.name : null,
          plan: Option.isSome(plan) ? describeHoldPlan(plan.value, live) : null,
        }
      })
}

/**
 * Serialize `plan` to its canonical JSON-portable descriptor. `live` is given,
 * in order, what the plan holds that the descriptor does not: a structured
 * keyed list's codec, a union's `beside` tests and a struct's symbol fields. Each
 * such place gives an entry whether or not it holds one, so the entries of two
 * plans of one descriptor are of the same places.
 */
export const describeHoldPlan = (plan: HoldPlan, live: Array<unknown> = []): HoldPlanDescriptor => {
  const of = (inner: HoldPlan) => describeHoldPlan(inner, live)
  const pair = mapPlanEntry(of)
  const maybe = (inner: Option.Option<HoldPlan>) => (Option.isSome(inner) ? of(inner.value) : null)
  return HoldPlan.$match(plan, {
    Absence: ({ write, forms, inner }): HoldPlanDescriptor => ({
      _tag: 'Absence',
      write,
      forms: absenceKinds.filter(kind => forms[kind]),
      inner: maybe(inner),
    }),
    Option: ({ inner, onlyIfOption, beside }): HoldPlanDescriptor => {
      live.push(beside?.of)
      return {
        _tag: 'Option',
        inner: maybe(inner),
        ...(onlyIfOption === true ? { onlyIfOption: true as const } : {}),
      }
    },
    Keyed: ({ field, structured, structuredRef, row, fallbackOnIllTyped }): HoldPlanDescriptor => {
      live.push(structuredRef)
      return {
        _tag: 'Keyed',
        field,
        structured: Boolean(structured),
        row: maybe(row),
        ...(fallbackOnIllTyped === true ? { fallbackOnIllTyped: true as const } : {}),
      }
    },
    Set: ({ element }): HoldPlanDescriptor => ({ _tag: 'Set', element: maybe(element) }),
    Array: ({ elements, rest }): HoldPlanDescriptor => ({
      _tag: 'Array',
      elements: elements.map(maybe),
      rest: maybe(rest),
    }),
    Fields: ({ fields, rest, known, closed }): HoldPlanDescriptor => {
      // Executable hashes describe fields in declaration order. Only the
      // execution plan uses the order of competing failures.
      const byName = new Map(fields)
      live.push(known.symbols.length === 0 ? undefined : new SymbolFields(known, byName))
      return {
        _tag: 'Fields',
        fields: known.names.flatMap(name => {
          const inner = byName.get(name)
          return inner === undefined ? [] : [pair([name, inner])]
        }),
        rest: describeRest(rest, live),
        known: [...known.names].sort(),
        ...(closed ? { closed: true as const } : {}),
      }
    },
    Variants: ({ tag, members }): HoldPlanDescriptor => ({
      _tag: 'Variants',
      tag,
      members: members.map(pair),
    }),
    ByVariant: ({ at, tag, members }): HoldPlanDescriptor => ({
      _tag: 'ByVariant',
      at: [...at],
      tag,
      members: members.map(pair),
    }),
    Recur: ({ of: ast }): HoldPlanDescriptor => {
      live.push(ast)
      return { _tag: 'Recur' }
    },
    Union: ({ members, choice }): HoldPlanDescriptor => {
      live.push(choice?.of)
      return { _tag: 'Union', members: members.map(of) }
    },
  })
}

/** Symbols have no canonical order. Match their child plans by identity, including unconverted keys. */
class SymbolFields {
  readonly #known: DeclaredKeys
  constructor(
    known: DeclaredKeys,
    readonly plans: ReadonlyMap<string | symbol, HoldPlan>,
  ) {
    this.#known = known
  }
  static is(value: unknown): value is SymbolFields {
    return typeof value === 'object' && value !== null && #known in value
  }
  get known() {
    return this.#known
  }
}

const sameRef = (a: unknown, b: unknown): boolean => {
  if (a === b) return true
  if (!SymbolFields.is(a) || !SymbolFields.is(b)) return false
  if (a.known.symbols.length !== b.known.symbols.length) return false
  return a.known.symbols.every(key => {
    if (!b.known.has(key)) return false
    const left = a.plans.get(key)
    const right = b.plans.get(key)
    return (
      left === right ||
      (left !== undefined &&
        right !== undefined &&
        Option.isSome(agreedHoldPlan([Option.some(left), Option.some(right)])))
    )
  })
}

/**
 * The single `HoldPlan` all entries agree on structurally (via canonical
 * `describeHoldPlan`, and the identity of what it leaves out), or none when
 * empty, when any entry is unheld, or when two entries disagree.
 */
export const agreedHoldPlan = (
  plans: ReadonlyArray<Option.Option<HoldPlan>>,
): Option.Option<HoldPlan> => {
  const firstOpt = plans[0]
  if (firstOpt === undefined || Option.isNone(firstOpt)) return Option.none()
  const first = firstOpt.value
  if (plans.length === 1) return Option.some(first)
  const firstRefs: Array<unknown> = []
  const firstDesc = describeHoldPlan(first, firstRefs)
  for (let i = 1; i < plans.length; i++) {
    const opt = plans[i]!
    if (Option.isNone(opt)) return Option.none()
    const candidate = opt.value
    const refs: Array<unknown> = []
    if (!sameData(describeHoldPlan(candidate, refs), firstDesc)) return Option.none()
    if (refs.length !== firstRefs.length || refs.some((ref, at) => !sameRef(ref, firstRefs[at])))
      return Option.none()
  }
  return Option.some(first)
}
