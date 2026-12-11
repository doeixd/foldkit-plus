/**
 * The single Schema-driven hold plan (`HoldPlan`) and its runtime executor
 * (`applyHoldPlan`), plus the lowerable keyed-list subset (`Holds`)
 * printed by `Compile` (`compileLower.ts`). Rebuilds `Option`, keyed lists
 * (`Arr.keyed`, `Key.by`), declared sets (`Sets.of`), tuples, arrays, structs,
 * unions, and shared union fields after a write without reading any Schema at
 * step time and without importing keyed-list, key-codec, or set modules.
 */
import { Data, Equal, Option } from 'effect'
import * as Node from './node.js'
import { FieldHoldKey } from './nodeKey.js'
import { textIdentity } from './nodeText.js'
import { isHeldList, readable, readAt } from './pathStore.js'
import type { VariantTag } from './transitionShape.js'
import { isPlainRecord, type FieldHoldMeta, type Holds, type WriteHolds } from './writeHoldRun.js'

export type { FieldHoldMeta, Holds, WriteHolds } from './writeHoldRun.js'

/**
 * Recursive Schema-driven plan for rebuilding held runtime values (`Option`,
 * `Arr.keyed` / `Key.by`, `Sets.of`, tuples, arrays, structs, unions, and
 * shared union fields with differing Schemas) after a write. Computed once per
 * Schema at definition time; never imports keyed-list, key-codec, or set
 * modules (each declaration carries its own constructor on its annotation).
 */
export type HoldPlan = Data.TaggedEnum<{
  Option: {
    readonly inner: Option.Option<HoldPlan>
    readonly onlyIfOption?: boolean | undefined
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
        Option: entry =>
          HoldPlan.Option({
            ...entry,
            inner: Option.map(entry.inner, p => shiftHoldPlan(p, prefix)),
          }),
        Keyed: entry =>
          HoldPlan.Keyed({ ...entry, row: Option.map(entry.row, p => shiftHoldPlan(p, prefix)) }),
        Set: entry =>
          HoldPlan.Set({
            ...entry,
            element: Option.map(entry.element, p => shiftHoldPlan(p, prefix)),
          }),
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
  onlyIfOption: boolean | undefined,
  previous: unknown,
  state: unknown,
  atTargetRoot: boolean,
  absent: boolean,
): unknown => {
  if (onlyIfOption === true && !Option.isOption(value)) return value
  if (atTargetRoot && absent && value === null) return null
  if (value === undefined) return undefined
  const prevIsOpt = Option.isOption(previous)
  const prevInner = prevIsOpt ? readable(previous) : undefined
  if (value === null) {
    return prevIsOpt && prevInner === null ? previous : Option.none()
  }
  const valueIsOpt = Option.isOption(value)
  const raw = valueIsOpt ? readable(value) : value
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

const applySetPlan = (
  value: unknown,
  setHold: (value: unknown, previous?: unknown) => unknown,
  elementPlan: Option.Option<HoldPlan>,
  previous: unknown,
  state: unknown,
): unknown => {
  if (Array.isArray(value)) {
    if (Option.isNone(elementPlan)) return setHold(value, previous)
    let next: Array<unknown> | undefined
    for (let i = 0; i < value.length; i++) {
      const kept = applyHoldPlan(value[i], elementPlan.value, undefined, state, false, false)
      if (Node.isRefusal(kept)) return kept
      if (Object.is(kept, value[i])) continue
      next ??= value.slice()
      next[i] = kept
    }
    return setHold(next ?? value, previous)
  }
  if (value instanceof Set) {
    if (Option.isNone(elementPlan)) return setHold(value, previous)
    const items: Array<unknown> = []
    let changed = false
    for (const item of value) {
      const kept = applyHoldPlan(item, elementPlan.value, undefined, state, false, false)
      if (Node.isRefusal(kept)) return kept
      if (!Object.is(kept, item)) changed = true
      items.push(kept)
    }
    return setHold(changed ? items : value, previous)
  }
  return value
}

const applyKeyedPlan = (
  value: unknown,
  field: string,
  structuredRef: unknown,
  keyed: (rows: ReadonlyArray<unknown>) => unknown,
  rowPlan: Option.Option<HoldPlan>,
  fallbackOnIllTyped: boolean | undefined,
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
    const prevRaw = readable(previous)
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
  const built = keyed(held.rows)
  if (fallbackOnIllTyped === true && Node.isRefusal(built) && built.reason === 'ill-typed') {
    return value
  }
  return built
}

const applyArrayPlan = (
  value: unknown,
  elements: ReadonlyArray<Option.Option<HoldPlan>>,
  rest: Option.Option<HoldPlan>,
  previous: unknown,
  state: unknown,
): unknown => {
  if (!Array.isArray(value)) return value
  const prevRaw = readable(previous)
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
  const prevRaw = readable(previous)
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
    Option: ({ inner, onlyIfOption }) =>
      applyOptionPlan(value, inner, onlyIfOption, previous, state, atTargetRoot, absent),
    Keyed: ({ field, structuredRef, keyed, row, fallbackOnIllTyped }) =>
      applyKeyedPlan(value, field, structuredRef, keyed, row, fallbackOnIllTyped, previous, state),
    Set: ({ hold: setHold, element }) => applySetPlan(value, setHold, element, previous, state),
    Array: ({ elements, rest }) => applyArrayPlan(value, elements, rest, previous, state),
    Fields: ({ fields, rest, known }) =>
      applyFieldsPlan(value, fields, rest, known, previous, state),
    Variants: ({ tag, members }) => {
      if (value === null || typeof value !== 'object' || Array.isArray(value)) return value
      const currentTag = (value as Readonly<Record<string, unknown>>)[tag]
      const matched = members.find(([each]) => Object.is(each, currentTag))
      if (matched === undefined) return value
      const prevRaw = readable(previous)
      const samePrev =
        prevRaw !== null &&
        typeof prevRaw === 'object' &&
        Object.is((prevRaw as Readonly<Record<string, unknown>>)[tag], currentTag)
          ? prevRaw
          : undefined
      return applyHoldPlan(value, matched[1], samePrev, state, false, false)
    },
    ByVariant: ({ at, tag, members }) => {
      const holder = readAt(at, state, false)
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
  held: plan,
  hold: (value, previous, state, absent) =>
    applyHoldPlan(value, plan, previous, state, true, absent ?? false),
  shift: prefix => makeWriteHolds(shiftHoldPlan(plan, prefix)),
})

/** Pure JS set rebuilder (imports neither `ops/set` nor `setHeld`), shared by `hydrateHoldPlan`. */
export const makeSetHold =
  (): ((value: unknown, previous?: unknown) => unknown) =>
  (value: unknown, previous?: unknown): unknown => {
    const prev = readable(previous)
    if (Array.isArray(value)) {
      const next = new Set(value)
      return prev instanceof Set && Equal.equals(textIdentity(prev), textIdentity(next))
        ? prev
        : next
    }
    return value instanceof Set &&
      prev instanceof Set &&
      Equal.equals(textIdentity(prev), textIdentity(value))
      ? prev
      : value
  }

/** Canonical JSON-portable description of a `HoldPlan`, for `Node.key`, `Artifact.fingerprint`, and wire round-trip. */
export type HoldPlanDescriptor =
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
      readonly rest: HoldPlanDescriptor | null
      readonly known: ReadonlyArray<string>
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

/** Serialize `plan` to its canonical JSON-portable descriptor. */
export const describeHoldPlan = (plan: HoldPlan): HoldPlanDescriptor =>
  HoldPlan.$match(plan, {
    Option: ({ inner, onlyIfOption }): HoldPlanDescriptor => ({
      _tag: 'Option',
      inner: Option.isSome(inner) ? describeHoldPlan(inner.value) : null,
      ...(onlyIfOption === true ? { onlyIfOption: true as const } : {}),
    }),
    Keyed: ({ field, structured, row, fallbackOnIllTyped }): HoldPlanDescriptor => ({
      _tag: 'Keyed',
      field,
      structured: Boolean(structured),
      row: Option.isSome(row) ? describeHoldPlan(row.value) : null,
      ...(fallbackOnIllTyped === true ? { fallbackOnIllTyped: true as const } : {}),
    }),
    Set: ({ element }): HoldPlanDescriptor => ({
      _tag: 'Set',
      element: Option.isSome(element) ? describeHoldPlan(element.value) : null,
    }),
    Array: ({ elements, rest }): HoldPlanDescriptor => ({
      _tag: 'Array',
      elements: elements.map(el => (Option.isSome(el) ? describeHoldPlan(el.value) : null)),
      rest: Option.isSome(rest) ? describeHoldPlan(rest.value) : null,
    }),
    Fields: ({ fields, rest, known }): HoldPlanDescriptor => ({
      _tag: 'Fields',
      fields: fields.map(([name, inner]) => [name, describeHoldPlan(inner)] as const),
      rest: Option.isSome(rest) ? describeHoldPlan(rest.value) : null,
      known: [...known].sort(),
    }),
    Variants: ({ tag, members }): HoldPlanDescriptor => ({
      _tag: 'Variants',
      tag,
      members: members.map(([t, inner]) => [t, describeHoldPlan(inner)] as const),
    }),
    ByVariant: ({ at, tag, members }): HoldPlanDescriptor => ({
      _tag: 'ByVariant',
      at: [...at],
      tag,
      members: members.map(([t, inner]) => [t, describeHoldPlan(inner)] as const),
    }),
    Union: ({ members }): HoldPlanDescriptor => ({
      _tag: 'Union',
      members: members.map(describeHoldPlan),
    }),
  })

/** Direct top-level (or Option-unwrapped) keyed metadata for `Compile` lowering compatibility. */
export const directKeyedMeta = (
  plan: HoldPlan,
): { readonly field: string; readonly structured: boolean } | undefined => {
  if (HoldPlan.$is('Keyed')(plan)) {
    return Option.isNone(plan.row) && plan.fallbackOnIllTyped !== true
      ? { field: plan.field, structured: Boolean(plan.structured) }
      : undefined
  }
  if (
    HoldPlan.$is('Option')(plan) &&
    plan.onlyIfOption !== true &&
    Option.isSome(plan.inner) &&
    HoldPlan.$is('Keyed')(plan.inner.value) &&
    Option.isNone(plan.inner.value.row) &&
    plan.inner.value.fallbackOnIllTyped !== true
  ) {
    return {
      field: plan.inner.value.field,
      structured: Boolean(plan.inner.value.structured),
    }
  }
  return undefined
}

/** Whether `plan` is a plain top-level `Option` with no nested holds (already encoded by `[name, true]`). */
export const isPlainOptionPlan = (plan: HoldPlan): boolean =>
  HoldPlan.$is('Option')(plan) && Option.isNone(plan.inner) && plan.onlyIfOption !== true

/** Build the `FieldHoldMeta` for `plan`, sharing one `applyHoldPlan` executor and canonical descriptor. */
export const makeFieldHoldMeta = (plan: HoldPlan): FieldHoldMeta => {
  const keyed = directKeyedMeta(plan)
  return {
    hold: value => applyHoldPlan(value, plan, undefined, undefined, true, false),
    plan,
    descriptor: describeHoldPlan(plan),
    ...(keyed === undefined ? {} : keyed),
  }
}

/** Attach `plan`'s hold metadata onto a `rec.make` field spec tuple, choosing the minimal tuple shape. */
export const attachFieldHold = (
  name: string,
  option: boolean,
  omitNull: boolean,
  plan: Option.Option<HoldPlan>,
): (readonly [string, boolean] | readonly [string, boolean, boolean]) & {
  readonly [FieldHoldKey]?: FieldHoldMeta
} => {
  if (Option.isNone(plan) || isPlainOptionPlan(plan.value)) {
    return omitNull ? [name, option, true] : [name, option]
  }
  const meta = makeFieldHoldMeta(plan.value)
  const entry =
    !omitNull && meta.field !== undefined
      ? ([name, option] as const)
      : ([name, option, omitNull] as const)
  Object.defineProperty(entry, FieldHoldKey, { value: meta })
  return entry
}

const structuredRefsOf = (plan: HoldPlan, out: Array<unknown>): void => {
  HoldPlan.$match(plan, {
    Keyed: ({ structured, structuredRef, row }) => {
      if (structured === true) out.push(structuredRef)
      if (Option.isSome(row)) structuredRefsOf(row.value, out)
    },
    Option: ({ inner }) => {
      if (Option.isSome(inner)) structuredRefsOf(inner.value, out)
    },
    Set: ({ element }) => {
      if (Option.isSome(element)) structuredRefsOf(element.value, out)
    },
    Array: ({ elements, rest }) => {
      for (const el of elements) if (Option.isSome(el)) structuredRefsOf(el.value, out)
      if (Option.isSome(rest)) structuredRefsOf(rest.value, out)
    },
    Fields: ({ fields, rest }) => {
      for (const [, inner] of fields) structuredRefsOf(inner, out)
      if (Option.isSome(rest)) structuredRefsOf(rest.value, out)
    },
    Variants: ({ members }) => {
      for (const [, inner] of members) structuredRefsOf(inner, out)
    },
    ByVariant: ({ members }) => {
      for (const [, inner] of members) structuredRefsOf(inner, out)
    },
    Union: ({ members }) => {
      for (const member of members) structuredRefsOf(member, out)
    },
  })
}

/**
 * The single `HoldPlan` all entries agree on structurally (via canonical
 * `describeHoldPlan` and `Key.by` codec identity), or none when empty, when
 * any entry is unheld, or when two entries disagree.
 */
export const agreedHoldPlan = (
  plans: ReadonlyArray<Option.Option<HoldPlan>>,
): Option.Option<HoldPlan> => {
  const firstOpt = plans[0]
  if (firstOpt === undefined || Option.isNone(firstOpt)) return Option.none()
  const first = firstOpt.value
  if (plans.length === 1) return Option.some(first)
  const firstDesc = JSON.stringify(describeHoldPlan(first))
  const firstRefs: Array<unknown> = []
  structuredRefsOf(first, firstRefs)
  for (let i = 1; i < plans.length; i++) {
    const opt = plans[i]!
    if (Option.isNone(opt)) return Option.none()
    const candidate = opt.value
    if (JSON.stringify(describeHoldPlan(candidate)) !== firstDesc) return Option.none()
    if (firstRefs.length > 0) {
      const refs: Array<unknown> = []
      structuredRefsOf(candidate, refs)
      if (refs.length !== firstRefs.length || refs.some((ref, idx) => ref !== firstRefs[idx])) {
        return Option.none()
      }
    }
  }
  return Option.some(first)
}
