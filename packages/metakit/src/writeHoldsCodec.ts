/**
 * Artifact wire hydration for `HoldPlanDescriptor` (`artifactDecode.ts`).
 * Kept separate from `writeHolds.ts` so pages that only construct or step
 * transitions never bundle the artifact wire decoder.
 */
import { Option, Result } from 'effect'
import { declaredKeys } from './holdPlanParts.js'
import { canonical, type Hashable } from './hash.js'
import { keyedFromRows } from './keyedList.js'
import * as Node from './node.js'
import type { VariantTag } from './transitionShape.js'
import { isPlainRecord } from './writeHoldRun.js'
import { absenceKinds, isAbsentWrite, type AbsentWrite, type OptionBeside } from './absenceWrite.js'
import { makeSetHold } from './setHeld.js'
import { describeHoldPlan, HoldPlan, type HoldPlanDescriptor } from './writeHolds.js'

export interface KeyedConstructor {
  readonly keyed: (rows: ReadonlyArray<unknown>) => unknown
  readonly structuredRef: unknown
  readonly ambiguous?: true | undefined
}

const descriptorKey = (desc: HoldPlanDescriptor | null): Option.Option<string> => {
  const res = canonical(desc as Hashable)
  return Result.isSuccess(res) ? Option.some(res.success) : Option.none()
}

const keyedLookupKey = (field: string, structured: boolean, rowDescriptor: string): string =>
  `${structured ? 'S' : 'K'}:${field}:${rowDescriptor}`

/** Walk every direct child `HoldPlan` of `plan`. */
const forEachChildPlan = (plan: HoldPlan, visit: (child: HoldPlan) => void): void => {
  HoldPlan.$match(plan, {
    Keyed: ({ row }) => {
      if (Option.isSome(row)) visit(row.value)
    },
    Set: ({ element }) => {
      if (Option.isSome(element)) visit(element.value)
    },
    Option: ({ inner }) => {
      if (Option.isSome(inner)) visit(inner.value)
    },
    Absence: ({ inner }) => {
      if (Option.isSome(inner)) visit(inner.value)
    },
    Array: ({ elements, rest }) => {
      for (const el of elements) if (Option.isSome(el)) visit(el.value)
      if (Option.isSome(rest)) visit(rest.value)
    },
    Fields: ({ fields, rest }) => {
      for (const [, inner] of fields) visit(inner)
      if (Option.isSome(rest)) visit(rest.value)
    },
    Variants: ({ members }) => {
      for (const [, inner] of members) visit(inner)
    },
    ByVariant: ({ members }) => {
      for (const [, inner] of members) visit(inner)
    },
    Union: ({ members }) => {
      for (const member of members) visit(member)
    },
  })
}

/** Collect every live `Keyed` row builder inside `plan` into `out`, keying by full structural identity and flagging collisions. */
export const collectKeyedConstructors = (
  plan: HoldPlan,
  out: Map<string, KeyedConstructor> = new Map(),
): Map<string, KeyedConstructor> => {
  if (HoldPlan.$is('Keyed')(plan)) {
    const { field, structured, structuredRef, keyed, row } = plan
    const rowDesc = descriptorKey(Option.isSome(row) ? describeHoldPlan(row.value) : null)
    if (Option.isSome(rowDesc)) {
      const key = keyedLookupKey(field, Boolean(structured), rowDesc.value)
      const prev = out.get(key)
      if (prev !== undefined && Boolean(structured) && prev.structuredRef !== structuredRef) {
        out.set(key, { keyed: prev.keyed, structuredRef: undefined, ambiguous: true })
      } else if (prev === undefined) {
        out.set(key, { keyed, structuredRef })
      }
    }
  }
  forEachChildPlan(plan, child => collectKeyedConstructors(child, out))
  return out
}

/** Collect every live `OptionBeside` inside `plan`, keyed by its `Option` descriptor and flagging collisions. */
export const collectOptionBesides = (
  plan: HoldPlan,
  out: Map<string, OptionBeside | 'ambiguous'> = new Map(),
): Map<string, OptionBeside | 'ambiguous'> => {
  if (HoldPlan.$is('Option')(plan) && plan.onlyIfOption === true && plan.beside !== undefined) {
    const key = descriptorKey(describeHoldPlan(plan))
    if (Option.isSome(key)) {
      const prev = out.get(key.value)
      if (prev !== undefined && (prev === 'ambiguous' || prev.of !== plan.beside.of)) {
        out.set(key.value, 'ambiguous')
      } else if (prev === undefined) {
        out.set(key.value, plan.beside)
      }
    }
  }
  forEachChildPlan(plan, child => collectOptionBesides(child, out))
  return out
}

/**
 * Where an expression's `Keyed` Schema is absent from both `schema` and
 * `result`: the rows as they are, refused where a keyed list by `field`
 * would refuse them (`keyedFromRows`: a row that is no record, a key no row
 * may hold, two rows holding one key).
 */
const scalarKeyFallback =
  (field: string) =>
  (rows: ReadonlyArray<unknown>): unknown => {
    const built = keyedFromRows({ keyField: field, whole: true }, rows)
    return Node.isRefusal(built) ? built : rows
  }

const isVariantTag = (v: unknown): v is VariantTag =>
  typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'

const holdPlanTags = {
  Absence: true,
  Option: true,
  Keyed: true,
  Set: true,
  Array: true,
  Fields: true,
  Variants: true,
  ByVariant: true,
  Union: true,
} satisfies Record<HoldPlanDescriptor['_tag'], true>

const isHoldPlanTag = (tag: unknown): tag is HoldPlanDescriptor['_tag'] =>
  typeof tag === 'string' && Object.hasOwn(holdPlanTags, tag)

const allowedKeys: Readonly<Record<HoldPlanDescriptor['_tag'], ReadonlySet<string>>> = {
  Absence: new Set(['_tag', 'write', 'forms', 'inner']),
  Option: new Set(['_tag', 'inner', 'onlyIfOption']),
  Keyed: new Set(['_tag', 'field', 'structured', 'row', 'fallbackOnIllTyped']),
  Set: new Set(['_tag', 'element']),
  Array: new Set(['_tag', 'elements', 'rest']),
  Fields: new Set(['_tag', 'fields', 'rest', 'known', 'closed']),
  Variants: new Set(['_tag', 'tag', 'members']),
  ByVariant: new Set(['_tag', 'at', 'tag', 'members']),
  Union: new Set(['_tag', 'members']),
}

const hasOnlyAllowedKeys = (
  raw: Readonly<Record<string, unknown>>,
  tag: HoldPlanDescriptor['_tag'],
): boolean => {
  const allowed = allowedKeys[tag]
  return Object.keys(raw).every(key => allowed.has(key))
}

const optionalTrueFlag = (
  raw: Readonly<Record<string, unknown>>,
  key: string,
): { readonly ok: true; readonly value: true | undefined } | { readonly ok: false } => {
  if (!Object.hasOwn(raw, key)) return { ok: true, value: undefined }
  return raw[key] === true ? { ok: true, value: true } : { ok: false }
}

const isCanonicalAbsence = (
  write: AbsentWrite,
  forms: ReadonlyArray<unknown>,
): forms is ReadonlyArray<(typeof absenceKinds)[number]> => {
  let lastIndex = -1
  for (const kind of forms) {
    if (typeof kind !== 'string') return false
    const idx = absenceKinds.indexOf(kind as (typeof absenceKinds)[number])
    if (idx <= lastIndex) return false
    lastIndex = idx
  }
  const hasNone = forms.includes('none')
  const hasNull = forms.includes('null')
  const hasOmitted = forms.includes('omitted')
  const hasUndefined = forms.includes('undefined')
  if (hasNone) return write === 'none'
  if (write === 'none') return false
  if (hasNull) return write === 'null'
  if (hasOmitted) return write === 'omit'
  if (write === 'omit') return false
  if (hasUndefined) return write === 'undefined'
  if (write === 'undefined') return false
  return write === 'refused' || write === 'null'
}

const variantTagKey = (tag: VariantTag): string => `${typeof tag}:${String(tag)}`

const validateVariantMembers = (
  raw: unknown,
): Option.Option<ReadonlyArray<readonly [VariantTag, HoldPlanDescriptor]>> => {
  if (!Array.isArray(raw) || raw.length === 0) return Option.none()
  const members: Array<readonly [VariantTag, HoldPlanDescriptor]> = []
  const seenTags = new Set<string>()
  for (const pair of raw) {
    if (!Array.isArray(pair) || pair.length !== 2 || !isVariantTag(pair[0])) return Option.none()
    const tk = variantTagKey(pair[0])
    if (seenTags.has(tk)) return Option.none()
    seenTags.add(tk)
    const inner = validateDescriptor(pair[1])
    if (Option.isNone(inner)) return Option.none()
    members.push([pair[0], inner.value])
  }
  return Option.some(members)
}

/** Strictly validate `raw` as a canonical `HoldPlanDescriptor` without resolving live refs. */
const validateDescriptor = (raw: unknown): Option.Option<HoldPlanDescriptor> => {
  if (!isPlainRecord(raw)) return Option.none()
  const tag = raw['_tag']
  if (!isHoldPlanTag(tag) || !hasOnlyAllowedKeys(raw, tag)) return Option.none()
  const subOpt = (v: unknown): Option.Option<HoldPlanDescriptor | null> =>
    v === null ? Option.some(null) : validateDescriptor(v)
  switch (tag) {
    case 'Absence': {
      const write = raw['write']
      const forms = raw['forms']
      if (!isAbsentWrite(write) || !Array.isArray(forms) || !isCanonicalAbsence(write, forms)) {
        return Option.none()
      }
      const inner = subOpt(raw['inner'])
      return Option.map(inner, value => ({
        _tag: 'Absence',
        write,
        forms: [...forms],
        inner: value,
      }))
    }
    case 'Option': {
      const flag = optionalTrueFlag(raw, 'onlyIfOption')
      if (!flag.ok) return Option.none()
      const inner = subOpt(raw['inner'])
      return Option.map(inner, value => ({
        _tag: 'Option',
        inner: value,
        ...(flag.value === true ? { onlyIfOption: true as const } : {}),
      }))
    }
    case 'Keyed': {
      const flag = optionalTrueFlag(raw, 'fallbackOnIllTyped')
      if (!flag.ok || typeof raw['field'] !== 'string' || typeof raw['structured'] !== 'boolean') {
        return Option.none()
      }
      const row = subOpt(raw['row'])
      return Option.map(row, value => ({
        _tag: 'Keyed',
        field: raw['field'] as string,
        structured: raw['structured'] as boolean,
        row: value,
        ...(flag.value === true ? { fallbackOnIllTyped: true as const } : {}),
      }))
    }
    case 'Set': {
      const element = subOpt(raw['element'])
      return Option.map(element, value => ({ _tag: 'Set', element: value }))
    }
    case 'Array': {
      if (!Array.isArray(raw['elements'])) return Option.none()
      const elements: Array<HoldPlanDescriptor | null> = []
      for (const item of raw['elements']) {
        const el = subOpt(item)
        if (Option.isNone(el)) return Option.none()
        elements.push(el.value)
      }
      const rest = subOpt(raw['rest'])
      if (Option.isNone(rest)) return Option.none()
      if (elements.every(el => el === null) && rest.value === null) return Option.none()
      return Option.some({ _tag: 'Array', elements, rest: rest.value })
    }
    case 'Fields': {
      const closed = optionalTrueFlag(raw, 'closed')
      if (!closed.ok || !Array.isArray(raw['fields']) || !Array.isArray(raw['known'])) {
        return Option.none()
      }
      const known: Array<string> = []
      const knownSet = new Set<string>()
      for (const k of raw['known']) {
        if (typeof k !== 'string' || knownSet.has(k)) return Option.none()
        if (known.length > 0 && known[known.length - 1]! > k) return Option.none()
        knownSet.add(k)
        known.push(k)
      }
      const fields: Array<readonly [string, HoldPlanDescriptor]> = []
      const seenFields = new Set<string>()
      for (const pair of raw['fields']) {
        if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== 'string') {
          return Option.none()
        }
        if (seenFields.has(pair[0]) || !knownSet.has(pair[0])) return Option.none()
        seenFields.add(pair[0])
        const inner = validateDescriptor(pair[1])
        if (Option.isNone(inner)) return Option.none()
        fields.push([pair[0], inner.value])
      }
      const rest = subOpt(raw['rest'])
      if (Option.isNone(rest)) return Option.none()
      if (fields.length === 0 && rest.value === null && closed.value !== true) return Option.none()
      return Option.some({
        _tag: 'Fields',
        fields,
        rest: rest.value,
        known,
        ...(closed.value === true ? { closed: true as const } : {}),
      })
    }
    case 'Variants': {
      if (typeof raw['tag'] !== 'string') return Option.none()
      return Option.map(validateVariantMembers(raw['members']), members => ({
        _tag: 'Variants',
        tag: raw['tag'] as string,
        members,
      }))
    }
    case 'ByVariant': {
      if (
        !Array.isArray(raw['at']) ||
        !raw['at'].every(s => typeof s === 'string') ||
        typeof raw['tag'] !== 'string'
      ) {
        return Option.none()
      }
      return Option.map(validateVariantMembers(raw['members']), members => ({
        _tag: 'ByVariant',
        at: [...(raw['at'] as ReadonlyArray<string>)],
        tag: raw['tag'] as string,
        members,
      }))
    }
    case 'Union': {
      if (!Array.isArray(raw['members']) || raw['members'].length < 2) return Option.none()
      const members: Array<HoldPlanDescriptor> = []
      for (const m of raw['members']) {
        const inner = validateDescriptor(m)
        if (Option.isNone(inner)) return Option.none()
        members.push(inner.value)
      }
      return Option.some({ _tag: 'Union', members })
    }
  }
}

const hydrateVariantMembers = (
  rawMembers: ReadonlyArray<readonly [VariantTag, HoldPlanDescriptor]>,
  keyedConstructors: ReadonlyMap<string, KeyedConstructor>,
  optionBesides?: ReadonlyMap<string, OptionBeside | 'ambiguous'>,
): Option.Option<ReadonlyArray<readonly [VariantTag, HoldPlan]>> => {
  const members: Array<readonly [VariantTag, HoldPlan]> = []
  for (const [tag, child] of rawMembers) {
    const inner = hydrateValidated(child, keyedConstructors, optionBesides)
    if (Option.isNone(inner)) return Option.none()
    members.push([tag, inner.value])
  }
  return Option.some(members)
}

const hydrateValidated = (
  desc: HoldPlanDescriptor,
  keyedConstructors: ReadonlyMap<string, KeyedConstructor>,
  optionBesides?: ReadonlyMap<string, OptionBeside | 'ambiguous'>,
): Option.Option<HoldPlan> => {
  const subOpt = (v: HoldPlanDescriptor | null): Option.Option<Option.Option<HoldPlan>> => {
    if (v === null) return Option.some(Option.none())
    const hydrated = hydrateValidated(v, keyedConstructors, optionBesides)
    return Option.isSome(hydrated) ? Option.some(Option.some(hydrated.value)) : Option.none()
  }
  switch (desc._tag) {
    case 'Absence': {
      const inner = subOpt(desc.inner)
      if (Option.isNone(inner)) return Option.none()
      return Option.some(
        HoldPlan.Absence({
          write: desc.write,
          forms: {
            none: desc.forms.includes('none'),
            null: desc.forms.includes('null'),
            omitted: desc.forms.includes('omitted'),
            undefined: desc.forms.includes('undefined'),
          },
          inner: inner.value,
        }),
      )
    }
    case 'Option': {
      const inner = subOpt(desc.inner)
      if (Option.isNone(inner)) return Option.none()
      let beside: OptionBeside | undefined
      if (desc.onlyIfOption === true && optionBesides !== undefined) {
        const key = descriptorKey(desc)
        if (Option.isNone(key)) return Option.none()
        const found = optionBesides.get(key.value)
        if (found === undefined || found === 'ambiguous') return Option.none()
        beside = found
      }
      return Option.some(
        HoldPlan.Option({
          inner: inner.value,
          onlyIfOption: desc.onlyIfOption,
          ...(beside === undefined ? {} : { beside }),
        }),
      )
    }
    case 'Keyed': {
      const row = subOpt(desc.row)
      if (Option.isNone(row)) return Option.none()
      const rowKey = descriptorKey(desc.row)
      if (Option.isNone(rowKey)) return Option.none()
      const found = keyedConstructors.get(keyedLookupKey(desc.field, desc.structured, rowKey.value))
      if (found?.ambiguous === true) return Option.none()
      if (found === undefined && desc.structured) return Option.none()
      return Option.some(
        HoldPlan.Keyed({
          field: desc.field,
          structured: desc.structured,
          structuredRef: found?.structuredRef,
          keyed: found?.keyed ?? scalarKeyFallback(desc.field),
          row: row.value,
          fallbackOnIllTyped: desc.fallbackOnIllTyped,
        }),
      )
    }
    case 'Set': {
      const element = subOpt(desc.element)
      if (Option.isNone(element)) return Option.none()
      return Option.some(HoldPlan.Set({ hold: makeSetHold(), element: element.value }))
    }
    case 'Array': {
      const elements: Array<Option.Option<HoldPlan>> = []
      for (const item of desc.elements) {
        const el = subOpt(item)
        if (Option.isNone(el)) return Option.none()
        elements.push(el.value)
      }
      const rest = subOpt(desc.rest)
      if (Option.isNone(rest)) return Option.none()
      return Option.some(HoldPlan.Array({ elements, rest: rest.value }))
    }
    case 'Fields': {
      const fields: Array<readonly [string, HoldPlan]> = []
      for (const [name, child] of desc.fields) {
        const inner = hydrateValidated(child, keyedConstructors, optionBesides)
        if (Option.isNone(inner)) return Option.none()
        fields.push([name, inner.value])
      }
      const rest = subOpt(desc.rest)
      if (Option.isNone(rest)) return Option.none()
      return Option.some(
        HoldPlan.Fields({
          fields,
          rest: rest.value,
          known: declaredKeys(desc.known),
          closed: desc.closed === true,
        }),
      )
    }
    case 'Variants': {
      const members = hydrateVariantMembers(desc.members, keyedConstructors, optionBesides)
      return Option.map(members, ms => HoldPlan.Variants({ tag: desc.tag, members: ms }))
    }
    case 'ByVariant': {
      const members = hydrateVariantMembers(desc.members, keyedConstructors, optionBesides)
      return Option.map(members, ms =>
        HoldPlan.ByVariant({ at: desc.at, tag: desc.tag, members: ms }),
      )
    }
    case 'Union': {
      const members: Array<HoldPlan> = []
      for (const child of desc.members) {
        const inner = hydrateValidated(child, keyedConstructors, optionBesides)
        if (Option.isNone(inner)) return Option.none()
        members.push(inner.value)
      }
      return Option.some(HoldPlan.Union({ members }))
    }
  }
}

/**
 * Hydrate a wire `HoldPlanDescriptor` back into a live `HoldPlan`.
 * Strictly validates canonical descriptor shape and fails closed if canonical
 * serialization fails. When `expected` is provided, requires exact canonical
 * agreement with `expected` (never falling back to independent hydration) so
 * receiver authority, composite key codecs, and union `beside` tests are preserved.
 */
export const hydrateHoldPlan = (
  raw: unknown,
  keyedConstructors: ReadonlyMap<string, KeyedConstructor>,
  expected?: HoldPlan,
  optionBesides?: ReadonlyMap<string, OptionBeside | 'ambiguous'>,
): Option.Option<HoldPlan> => {
  const validated = validateDescriptor(raw)
  if (Option.isNone(validated)) return Option.none()
  const gotKey = descriptorKey(validated.value)
  if (Option.isNone(gotKey)) return Option.none()
  if (expected !== undefined) {
    const wantKey = descriptorKey(describeHoldPlan(expected))
    return Option.isSome(wantKey) && wantKey.value === gotKey.value
      ? Option.some(expected)
      : Option.none()
  }
  return hydrateValidated(validated.value, keyedConstructors, optionBesides)
}
