/**
 * The single Schema-driven hold plan (`HoldPlan`) and its runtime executor
 * (`applyHoldPlan`), plus the lowerable keyed-list subset (`Holds`)
 * printed by `Compile` (`compileLower.ts`). Rebuilds `Option`, keyed lists
 * (`Arr.keyed`, `Key.by`), declared sets (`Sets.of`), tuples, arrays, structs,
 * unions, and shared union fields after a write without reading any Schema at
 * step time and without importing keyed-list, key-codec, or set modules.
 */
import { Data, Option } from 'effect'
import * as Node from './node.js'
import * as Path from './path.js'
import { isHeldList } from './pathStore.js'
import type { VariantTag } from './transitionShape.js'

/**
 * Lowerable keyed-list subset of a hold plan (`compileLower.ts` prints it as
 * `@doeixd/metakit/lowered`'s `Plan`).
 */
export type Holds =
  | {
      readonly _tag: 'Keyed'
      readonly field: string
      readonly structured?: boolean | undefined
      readonly keyed: (rows: ReadonlyArray<unknown>) => unknown
    }
  | { readonly _tag: 'Fields'; readonly fields: ReadonlyArray<readonly [string, Holds]> }
  | {
      readonly _tag: 'Variants'
      readonly tag: string
      readonly members: ReadonlyArray<readonly [VariantTag, Holds]>
    }

/** What a write records of where its value holds keyed lists, declared sets, or Options: the lowerable keyed plan (where any), `hold` for the step, and optional `shift` for lifting without an outer state Schema. */
export interface WriteHolds {
  readonly plan?: Holds | undefined
  readonly hold: (value: unknown, previous?: unknown, state?: unknown, absent?: boolean) => unknown
  readonly shift?: ((prefix: ReadonlyArray<string>) => WriteHolds) | undefined
}

/**
 * Recursive Schema-driven plan for rebuilding held runtime values (`Option`,
 * `Arr.keyed` / `Key.by`, `Sets.of`, tuples, arrays, structs, unions, and
 * shared union fields with differing Schemas) after a write. Computed once per
 * Schema at definition time; never imports keyed-list, key-codec, or set
 * modules (each declaration carries its own constructor on its annotation).
 */
export type HoldPlan = Data.TaggedEnum<{
  Option: { readonly inner: Option.Option<HoldPlan> }
  Keyed: {
    readonly field: string
    readonly structured?: boolean | undefined
    readonly structuredRef?: unknown
    readonly keyed: (rows: ReadonlyArray<unknown>) => unknown
    readonly row: Option.Option<HoldPlan>
  }
  Set: {
    readonly hold: (value: unknown, previous?: unknown) => unknown
  }
  Array: {
    readonly elements: ReadonlyArray<Option.Option<HoldPlan>>
    readonly rest: Option.Option<HoldPlan>
  }
  Fields: {
    readonly fields: ReadonlyArray<readonly [string, HoldPlan]>
    readonly rest: Option.Option<HoldPlan>
    readonly known: ReadonlySet<string>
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
  }
}>

export const HoldPlan = Data.taggedEnum<HoldPlan>()

const rebuildList = (value: unknown, previous: unknown): unknown =>
  isHeldList(previous) && Array.isArray(value) ? previous.rebuild(value) : value

/** Preserve the storage form known by the Schema, or by the previous value on a schema-less write. */
export const holdWrite = (
  value: unknown,
  previous: Option.Option<unknown>,
  state: unknown,
  plan: WriteHolds | undefined,
): unknown => {
  const held = Option.getOrUndefined(previous)
  const planned =
    plan === undefined ? value : plan.hold(value, held, state, Option.isNone(previous))
  if (Node.isRefusal(planned)) return planned
  if (!Option.isOption(held)) return plan === undefined ? rebuildList(planned, held) : planned

  // A lifted write can know the child's Schema without knowing the parent wraps it in an Option.
  const inner = Option.getOrNull(held)
  const raw = Path.readable(planned)
  const kept = rebuildList(raw, inner)
  if (Node.isRefusal(kept)) return kept
  if (Object.is(inner, kept)) return held
  return Option.isOption(planned) && Object.is(raw, kept) ? planned : Option.fromNullOr(kept)
}

const isPlainRecord = (value: unknown): value is Readonly<Record<string, unknown>> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const proto: unknown = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

/**
 * Convert a held runtime value (`Option`, `HeldList`, `Set`, array, plain
 * object) into a plain JSON-domain literal value (`Node.Lit`). The write-side
 * hold plan rebuilds every held form from the Schema when stepped.
 */
export const plainHeld = (value: unknown): unknown => {
  if (Option.isOption(value)) {
    const inner = Path.readable(value)
    return inner === null ? null : plainHeld(inner)
  }
  if (Path.isHeldList(value)) return value.toArray().map(plainHeld)
  if (value instanceof Set) return [...value].map(plainHeld)
  if (Array.isArray(value)) return value.map(plainHeld)
  if (isPlainRecord(value)) {
    return Object.fromEntries(Object.entries(value).map(([key, each]) => [key, plainHeld(each)]))
  }
  return value
}

/** Whether `plan` contains any `Keyed` list or declared `Sets.of` anywhere inside it. */
export const containsKeyedOrSet = (plan: HoldPlan): boolean =>
  HoldPlan.$match(plan, {
    Keyed: () => true,
    Set: () => true,
    Option: ({ inner }) => Option.exists(inner, containsKeyedOrSet),
    Array: ({ elements, rest }) =>
      elements.some(el => Option.exists(el, containsKeyedOrSet)) ||
      Option.exists(rest, containsKeyedOrSet),
    Fields: ({ fields, rest }) =>
      fields.some(([, inner]) => containsKeyedOrSet(inner)) ||
      Option.exists(rest, containsKeyedOrSet),
    Variants: ({ members }) => members.some(([, inner]) => containsKeyedOrSet(inner)),
    ByVariant: ({ members }) => members.some(([, inner]) => containsKeyedOrSet(inner)),
    Union: ({ members }) => members.some(containsKeyedOrSet),
  })

/** Whether `plan` contains any `Keyed` list anywhere inside it (fields, index signatures, arrays, tuples, Options, unions). */
export const containsKeyed = (plan: HoldPlan): boolean =>
  HoldPlan.$match(plan, {
    Keyed: () => true,
    Set: () => false,
    Option: ({ inner }) => Option.exists(inner, containsKeyed),
    Array: ({ elements, rest }) =>
      elements.some(el => Option.exists(el, containsKeyed)) || Option.exists(rest, containsKeyed),
    Fields: ({ fields, rest }) =>
      fields.some(([, inner]) => containsKeyed(inner)) || Option.exists(rest, containsKeyed),
    Variants: ({ members }) => members.some(([, inner]) => containsKeyed(inner)),
    ByVariant: ({ members }) => members.some(([, inner]) => containsKeyed(inner)),
    Union: ({ members }) => members.some(containsKeyed),
  })

/**
 * Project `plan` to the 3-variant `Holds` subset (`Keyed | Fields | Variants`)
 * that `@doeixd/metakit/lowered` can execute directly; `undefined` when any
 * `Keyed` or `Set` hold in `plan` cannot be lowered soundly.
 */
export const lowerablePlan = (plan: HoldPlan): Holds | undefined =>
  HoldPlan.$match(plan, {
    Set: () => undefined,
    ByVariant: () => undefined,
    Option: () => undefined,
    Array: () => undefined,
    Keyed: ({ field, structured, keyed, row }): Holds | undefined =>
      Option.exists(row, containsKeyedOrSet)
        ? undefined
        : { _tag: 'Keyed', field, structured, keyed },
    Fields: ({ fields, rest }): Holds | undefined => {
      if (Option.exists(rest, containsKeyedOrSet)) return undefined
      const kept: Array<readonly [string, Holds]> = []
      for (const [name, inner] of fields) {
        if (!containsKeyedOrSet(inner)) continue
        const sub = lowerablePlan(inner)
        if (sub === undefined) return undefined
        kept.push([name, sub])
      }
      return kept.length === 0 ? undefined : { _tag: 'Fields', fields: kept }
    },
    Variants: ({ tag, members }): Holds | undefined => {
      const kept: Array<readonly [VariantTag, Holds]> = []
      for (const [variantTag, inner] of members) {
        if (!containsKeyedOrSet(inner)) continue
        const sub = lowerablePlan(inner)
        if (sub === undefined) return undefined
        kept.push([variantTag, sub])
      }
      return kept.length === 0 ? undefined : { _tag: 'Variants', tag, members: kept }
    },
    Union: ({ members }) => {
      const relevant = members.filter(containsKeyedOrSet)
      return relevant.length === 1 ? lowerablePlan(relevant[0]!) : undefined
    },
  })

/**
 * Extract the `Keyed | Fields | Variants` places from `plan` (ignoring sibling
 * `Set` / `Option` / `Array` entries), for `Compile`'s whole-state `keyedPlaces`
 * and `mayBeKeyed` queries.
 */
export const keyedPlacesPlan = (plan: HoldPlan): Holds | undefined =>
  HoldPlan.$match(plan, {
    Set: () => undefined,
    Option: () => undefined,
    Array: () => undefined,
    ByVariant: () => undefined,
    Keyed: ({ field, structured, keyed }): Holds | undefined => ({
      _tag: 'Keyed',
      field,
      structured,
      keyed,
    }),
    Fields: ({ fields }): Holds | undefined => {
      const kept = fields.flatMap(([name, inner]) => {
        const sub = keyedPlacesPlan(inner)
        return sub === undefined ? [] : ([[name, sub]] as const)
      })
      return kept.length === 0 ? undefined : { _tag: 'Fields', fields: kept }
    },
    Variants: ({ tag, members }): Holds | undefined => {
      const kept = members.flatMap(([variantTag, inner]) => {
        const sub = keyedPlacesPlan(inner)
        return sub === undefined ? [] : ([[variantTag, sub]] as const)
      })
      return kept.length === 0 ? undefined : { _tag: 'Variants', tag, members: kept }
    },
    Union: ({ members }) => {
      const found = members.flatMap(member => {
        const sub = keyedPlacesPlan(member)
        return sub === undefined ? [] : [sub]
      })
      return found.length === 1 ? found[0] : undefined
    },
  })

/** Shift every `ByVariant.at` inside `plan` by `prefix` when lifting without an outer state Schema. */
export const shiftHoldPlan = (plan: HoldPlan, prefix: ReadonlyArray<string>): HoldPlan =>
  prefix.length === 0
    ? plan
    : HoldPlan.$match(plan, {
        Option: ({ inner }) =>
          HoldPlan.Option({ inner: Option.map(inner, p => shiftHoldPlan(p, prefix)) }),
        Keyed: entry =>
          HoldPlan.Keyed({ ...entry, row: Option.map(entry.row, p => shiftHoldPlan(p, prefix)) }),
        Set: () => plan,
        Array: ({ elements, rest }) =>
          HoldPlan.Array({
            elements: elements.map(el => Option.map(el, p => shiftHoldPlan(p, prefix))),
            rest: Option.map(rest, p => shiftHoldPlan(p, prefix)),
          }),
        Fields: ({ fields, rest, known }) =>
          HoldPlan.Fields({
            fields: fields.map(([name, inner]) => [name, shiftHoldPlan(inner, prefix)] as const),
            rest: Option.map(rest, inner => shiftHoldPlan(inner, prefix)),
            known,
          }),
        Variants: ({ tag, members }) =>
          HoldPlan.Variants({
            tag,
            members: members.map(([t, inner]) => [t, shiftHoldPlan(inner, prefix)] as const),
          }),
        ByVariant: ({ at, tag, members }) =>
          HoldPlan.ByVariant({
            at: [...prefix, ...at],
            tag,
            members: members.map(([t, inner]) => [t, shiftHoldPlan(inner, prefix)] as const),
          }),
        Union: ({ members }) =>
          HoldPlan.Union({ members: members.map(member => shiftHoldPlan(member, prefix)) }),
      })

const applyOptionPlan = (
  value: unknown,
  inner: Option.Option<HoldPlan>,
  previous: unknown,
  state: unknown,
  atTargetRoot: boolean,
  absent: boolean,
): unknown => {
  if (atTargetRoot && absent && value === null) return null
  if (value === undefined) return undefined
  const prevIsOpt = Option.isOption(previous)
  const prevInner = prevIsOpt ? Path.readable(previous) : undefined
  if (value === null) {
    return prevIsOpt && prevInner === null ? previous : Option.none()
  }
  const valueIsOpt = Option.isOption(value)
  const raw = valueIsOpt ? Path.readable(value) : value
  if (raw === null) {
    return prevIsOpt && prevInner === null ? previous : valueIsOpt ? value : Option.none()
  }
  const kept = Option.isSome(inner)
    ? applyHoldPlan(
        raw,
        inner.value,
        prevInner === null ? undefined : prevInner,
        state,
        false,
        false,
      )
    : raw
  if (Node.isRefusal(kept)) return kept
  if (prevIsOpt && prevInner !== null && Object.is(prevInner, kept)) return previous
  if (valueIsOpt && Object.is(raw, kept)) return value
  return Option.some(kept)
}

const applyKeyedPlan = (
  value: unknown,
  field: string,
  structuredRef: unknown,
  keyed: (rows: ReadonlyArray<unknown>) => unknown,
  rowPlan: Option.Option<HoldPlan>,
  previous: unknown,
  state: unknown,
): unknown => {
  const alreadyKeyed =
    isHeldList(value) && value.keyField === field && value.structured === structuredRef
  // Fast O(1) path: a matching HeldList whose rows carry no nested held forms needs no scan.
  if (alreadyKeyed && Option.isNone(rowPlan)) return value

  const holdRows = (
    rows: ReadonlyArray<unknown>,
  ): { readonly rows: ReadonlyArray<unknown>; readonly changed: boolean } | Node.Refusal => {
    if (Option.isNone(rowPlan)) return { rows, changed: false }
    const prevRaw = Path.readable(previous)
    const prevHeld = isHeldList(prevRaw) ? prevRaw : undefined
    const prevRows =
      prevHeld !== undefined ? prevHeld.toArray() : Array.isArray(prevRaw) ? prevRaw : undefined
    let next: Array<unknown> | undefined
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i]
      let prevRow: unknown = prevRows?.[i]
      if (
        prevHeld !== undefined &&
        structuredRef === undefined &&
        row !== null &&
        typeof row === 'object' &&
        Object.hasOwn(row, field)
      ) {
        const looked = Option.flatMap(
          prevHeld.keyOf((row as Readonly<Record<string, unknown>>)[field]),
          k => prevHeld.get(k),
        )
        if (Option.isSome(looked)) prevRow = looked.value
      }
      const kept = applyHoldPlan(row, rowPlan.value, prevRow, state, false, false)
      if (Node.isRefusal(kept)) return kept
      if (Object.is(kept, row)) continue
      next ??= rows.slice()
      next[i] = kept
    }
    return next === undefined ? { rows, changed: false } : { rows: next, changed: true }
  }

  if (alreadyKeyed) {
    const held = holdRows(value.toArray())
    if (Node.isRefusal(held)) return held
    return held.changed ? value.rebuild(held.rows) : value
  }
  const source = isHeldList(value) ? value.toArray() : Array.isArray(value) ? value : undefined
  if (source === undefined) return value
  const held = holdRows(source)
  if (Node.isRefusal(held)) return held
  return keyed(held.rows)
}

const applyArrayPlan = (
  value: unknown,
  elements: ReadonlyArray<Option.Option<HoldPlan>>,
  rest: Option.Option<HoldPlan>,
  previous: unknown,
  state: unknown,
): unknown => {
  if (!Array.isArray(value)) return value
  const prevRaw = Path.readable(previous)
  const prevArr = Array.isArray(prevRaw) ? prevRaw : undefined
  let next: Array<unknown> | undefined
  for (let i = 0; i < value.length; i++) {
    const slot = i < elements.length ? elements[i]! : rest
    if (Option.isNone(slot)) continue
    const kept = applyHoldPlan(value[i], slot.value, prevArr?.[i], state, false, false)
    if (Node.isRefusal(kept)) return kept
    if (Object.is(kept, value[i])) continue
    next ??= value.slice()
    next[i] = kept
  }
  return next ?? value
}

const setOwn = (target: Record<string, unknown>, key: string, value: unknown): void => {
  if (key === '__proto__') {
    Object.defineProperty(target, key, {
      value,
      writable: true,
      enumerable: true,
      configurable: true,
    })
  } else {
    target[key] = value
  }
}

const applyFieldsPlan = (
  value: unknown,
  fields: ReadonlyArray<readonly [string, HoldPlan]>,
  rest: Option.Option<HoldPlan>,
  known: ReadonlySet<string>,
  previous: unknown,
  state: unknown,
): unknown => {
  if (
    value === null ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    isHeldList(value) ||
    value instanceof Set ||
    Option.isOption(value)
  ) {
    return value
  }
  const record = value as Readonly<Record<string, unknown>>
  const prevRaw = Path.readable(previous)
  const prevRec =
    prevRaw !== null && typeof prevRaw === 'object'
      ? (prevRaw as Readonly<Record<string, unknown>>)
      : undefined
  let next: Record<string, unknown> | undefined
  for (const [field, inner] of fields) {
    if (!Object.hasOwn(record, field)) continue
    const prevField =
      prevRec !== undefined && Object.hasOwn(prevRec, field) ? prevRec[field] : undefined
    const kept = applyHoldPlan(record[field], inner, prevField, state, false, false)
    if (Node.isRefusal(kept)) return kept
    if (Object.is(kept, record[field])) continue
    next ??= { ...record }
    setOwn(next, field, kept)
  }
  if (Option.isSome(rest)) {
    for (const key of Object.keys(record)) {
      if (known.has(key)) continue
      const prevField =
        prevRec !== undefined && Object.hasOwn(prevRec, key) ? prevRec[key] : undefined
      const kept = applyHoldPlan(record[key], rest.value, prevField, state, false, false)
      if (Node.isRefusal(kept)) return kept
      if (Object.is(kept, record[key])) continue
      next ??= { ...record }
      setOwn(next, key, kept)
    }
  }
  return next ?? record
}

/** Execute `plan` on a written `value`, preserving no-op reference identity against `previous`. */
export const applyHoldPlan = (
  value: unknown,
  plan: HoldPlan,
  previous?: unknown,
  state?: unknown,
  atTargetRoot = true,
  absent = false,
): unknown =>
  HoldPlan.$match(plan, {
    Option: ({ inner }) => applyOptionPlan(value, inner, previous, state, atTargetRoot, absent),
    Keyed: ({ field, structuredRef, keyed, row }) =>
      applyKeyedPlan(value, field, structuredRef, keyed, row, previous, state),
    Set: ({ hold: setHold }) => setHold(value, previous),
    Array: ({ elements, rest }) => applyArrayPlan(value, elements, rest, previous, state),
    Fields: ({ fields, rest, known }) =>
      applyFieldsPlan(value, fields, rest, known, previous, state),
    Variants: ({ tag, members }) => {
      if (value === null || typeof value !== 'object' || Array.isArray(value)) return value
      const currentTag = (value as Readonly<Record<string, unknown>>)[tag]
      const matched = members.find(([each]) => Object.is(each, currentTag))
      if (matched === undefined) return value
      const prevRaw = Path.readable(previous)
      const samePrev =
        prevRaw !== null &&
        typeof prevRaw === 'object' &&
        Object.is((prevRaw as Readonly<Record<string, unknown>>)[tag], currentTag)
          ? prevRaw
          : undefined
      return applyHoldPlan(value, matched[1], samePrev, state, false, false)
    },
    ByVariant: ({ at, tag, members }) => {
      const holder = Path.readAt(at, state, false)
      if (Option.isNone(holder)) return value
      const union = holder.value
      if (union === null || typeof union !== 'object' || !Object.hasOwn(union, tag)) return value
      const currentTag = (union as Readonly<Record<string, unknown>>)[tag]
      const matched = members.find(([each]) => Object.is(each, currentTag))
      return matched === undefined
        ? value
        : applyHoldPlan(value, matched[1], previous, state, atTargetRoot, absent)
    },
    Union: ({ members }) => {
      for (const member of members) {
        const next = applyHoldPlan(value, member, previous, state, atTargetRoot, absent)
        if (Node.isRefusal(next) || !Object.is(next, value)) return next
      }
      return value
    },
  })

/** Build a `WriteHolds` closure around `plan` with its lowerable projection and lift shifter. */
export const makeWriteHolds = (plan: HoldPlan): WriteHolds => ({
  plan: lowerablePlan(plan),
  hold: (value, previous, state, absent) =>
    applyHoldPlan(value, plan, previous, state, true, absent ?? false),
  shift: prefix => makeWriteHolds(shiftHoldPlan(plan, prefix)),
})
