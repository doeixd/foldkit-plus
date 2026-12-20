/**
 * Artifact wire hydration for `HoldPlanDescriptor` (`artifactDecode.ts`).
 * Kept separate from `writeHolds.ts` so pages that only construct or step
 * transitions never bundle the artifact wire decoder.
 */
import { Option } from 'effect'
import * as Node from './node.js'
import { refusedForEquality, textIdentity } from './nodeText.js'
import { readable } from './pathStore.js'
import type { VariantTag } from './transitionShape.js'
import { isPlainRecord } from './writeHoldRun.js'
import { absenceKinds, isAbsentWrite } from './absenceWrite.js'
import { HoldPlan, makeSetHold, type HoldPlanDescriptor } from './writeHolds.js'

export interface KeyedConstructor {
  readonly keyed: (rows: ReadonlyArray<unknown>) => unknown
  readonly structuredRef: unknown
}

const keyedLookupKey = (field: string, structured: boolean): string =>
  `${structured ? 'S' : 'K'}:${field}`

/** Collect every live `Keyed` row builder inside `plan` into `out` (keyed by `(field, structured)`). */
export const collectKeyedConstructors = (
  plan: HoldPlan,
  out: Map<string, KeyedConstructor> = new Map(),
): Map<string, KeyedConstructor> => {
  HoldPlan.$match(plan, {
    Keyed: ({ field, structured, structuredRef, keyed, row }) => {
      out.set(keyedLookupKey(field, Boolean(structured)), { keyed, structuredRef })
      if (Option.isSome(row)) collectKeyedConstructors(row.value, out)
    },
    Set: ({ element }) => {
      if (Option.isSome(element)) collectKeyedConstructors(element.value, out)
    },
    Option: ({ inner }) => {
      if (Option.isSome(inner)) collectKeyedConstructors(inner.value, out)
    },
    Absence: ({ inner }) => {
      if (Option.isSome(inner)) collectKeyedConstructors(inner.value, out)
    },
    Array: ({ elements, rest }) => {
      for (const el of elements) if (Option.isSome(el)) collectKeyedConstructors(el.value, out)
      if (Option.isSome(rest)) collectKeyedConstructors(rest.value, out)
    },
    Fields: ({ fields, rest }) => {
      for (const [, inner] of fields) collectKeyedConstructors(inner, out)
      if (Option.isSome(rest)) collectKeyedConstructors(rest.value, out)
    },
    Variants: ({ members }) => {
      for (const [, inner] of members) collectKeyedConstructors(inner, out)
    },
    ByVariant: ({ members }) => {
      for (const [, inner] of members) collectKeyedConstructors(inner, out)
    },
    Union: ({ members }) => {
      for (const member of members) collectKeyedConstructors(member, out)
    },
  })
  return out
}

/** Scalar duplicate-key enforcer used only when decoding an expression whose `Keyed` Schema is absent from both `schema` and `result`. */
const scalarKeyFallback =
  (field: string) =>
  (rows: ReadonlyArray<unknown>): unknown => {
    const seen = new Set<unknown>()
    for (const row of rows) {
      if (row === null || typeof row !== 'object' || Array.isArray(row)) {
        return Node.illTyped('keyed', 'a record', row)
      }
      const raw = Object.hasOwn(row, field)
        ? readable((row as Readonly<Record<string, unknown>>)[field])
        : null
      if (raw !== null && raw !== undefined) {
        const refused = refusedForEquality('keyed', raw)
        if (refused !== undefined) return refused
        if (typeof raw === 'number' && !Number.isFinite(raw)) {
          return new Node.Refusal({
            reason: 'non-finite',
            at: 'keyed',
            detail: `key "${field}" is ${raw}`,
          })
        }
      }
      const key = raw === undefined ? null : textIdentity(raw)
      if (seen.has(key)) {
        return new Node.Refusal({
          reason: 'duplicate-key',
          at: 'keyed',
          detail: `duplicate key ${String(key)} on field "${field}"`,
        })
      }
      seen.add(key)
    }
    return rows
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

/** Hydrate a wire `HoldPlanDescriptor` back into a live `HoldPlan` using `keyedConstructors`. */
export const hydrateHoldPlan = (
  raw: unknown,
  keyedConstructors: ReadonlyMap<string, KeyedConstructor>,
): Option.Option<HoldPlan> => {
  if (!isPlainRecord(raw)) return Option.none()
  const tag = raw['_tag']
  if (!isHoldPlanTag(tag)) return Option.none()
  const subOpt = (v: unknown): Option.Option<Option.Option<HoldPlan>> => {
    if (v === null) return Option.some(Option.none())
    const hydrated = hydrateHoldPlan(v, keyedConstructors)
    return Option.isSome(hydrated) ? Option.some(Option.some(hydrated.value)) : Option.none()
  }
  switch (tag) {
    case 'Absence': {
      const write = raw['write']
      const forms = raw['forms']
      if (
        !isAbsentWrite(write) ||
        !Array.isArray(forms) ||
        !forms.every(kind => absenceKinds.includes(kind))
      )
        return Option.none()
      const inner = subOpt(raw['inner'])
      if (Option.isNone(inner)) return Option.none()
      return Option.some(
        HoldPlan.Absence({
          write,
          forms: {
            none: forms.includes('none'),
            null: forms.includes('null'),
            omitted: forms.includes('omitted'),
            undefined: forms.includes('undefined'),
          },
          inner: inner.value,
        }),
      )
    }
    case 'Option': {
      const inner = subOpt(raw['inner'])
      if (Option.isNone(inner)) return Option.none()
      const onlyIfOption = raw['onlyIfOption'] === true ? true : undefined
      return Option.some(HoldPlan.Option({ inner: inner.value, onlyIfOption }))
    }
    case 'Keyed': {
      if (typeof raw['field'] !== 'string' || typeof raw['structured'] !== 'boolean') {
        return Option.none()
      }
      const row = subOpt(raw['row'])
      if (Option.isNone(row)) return Option.none()
      const found = keyedConstructors.get(keyedLookupKey(raw['field'], raw['structured']))
      if (found === undefined && raw['structured']) return Option.none()
      const fallbackOnIllTyped = raw['fallbackOnIllTyped'] === true ? true : undefined
      return Option.some(
        HoldPlan.Keyed({
          field: raw['field'],
          structured: raw['structured'],
          structuredRef: found?.structuredRef,
          keyed: found?.keyed ?? scalarKeyFallback(raw['field']),
          row: row.value,
          fallbackOnIllTyped,
        }),
      )
    }
    case 'Set': {
      const element = subOpt(raw['element'])
      if (Option.isNone(element)) return Option.none()
      return Option.some(HoldPlan.Set({ hold: makeSetHold(), element: element.value }))
    }
    case 'Array': {
      if (!Array.isArray(raw['elements'])) return Option.none()
      const elements: Array<Option.Option<HoldPlan>> = []
      for (const item of raw['elements']) {
        const el = subOpt(item)
        if (Option.isNone(el)) return Option.none()
        elements.push(el.value)
      }
      const rest = subOpt(raw['rest'])
      if (Option.isNone(rest)) return Option.none()
      return Option.some(HoldPlan.Array({ elements, rest: rest.value }))
    }
    case 'Fields': {
      if (!Array.isArray(raw['fields']) || !Array.isArray(raw['known'])) return Option.none()
      const fields: Array<readonly [string, HoldPlan]> = []
      for (const pair of raw['fields']) {
        if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== 'string') {
          return Option.none()
        }
        const inner = hydrateHoldPlan(pair[1], keyedConstructors)
        if (Option.isNone(inner)) return Option.none()
        fields.push([pair[0], inner.value])
      }
      const rest = subOpt(raw['rest'])
      if (Option.isNone(rest)) return Option.none()
      if (!raw['known'].every(k => typeof k === 'string')) return Option.none()
      return Option.some(
        HoldPlan.Fields({
          fields,
          rest: rest.value,
          known: new Set(raw['known'] as ReadonlyArray<string>),
          closed: raw['closed'] === true,
        }),
      )
    }
    case 'Variants': {
      if (typeof raw['tag'] !== 'string' || !Array.isArray(raw['members'])) return Option.none()
      const members: Array<readonly [VariantTag, HoldPlan]> = []
      for (const pair of raw['members']) {
        if (!Array.isArray(pair) || pair.length !== 2 || !isVariantTag(pair[0])) {
          return Option.none()
        }
        const inner = hydrateHoldPlan(pair[1], keyedConstructors)
        if (Option.isNone(inner)) return Option.none()
        members.push([pair[0], inner.value])
      }
      return Option.some(HoldPlan.Variants({ tag: raw['tag'], members }))
    }
    case 'ByVariant': {
      if (
        !Array.isArray(raw['at']) ||
        !raw['at'].every(s => typeof s === 'string') ||
        typeof raw['tag'] !== 'string' ||
        !Array.isArray(raw['members'])
      ) {
        return Option.none()
      }
      const members: Array<readonly [VariantTag, HoldPlan]> = []
      for (const pair of raw['members']) {
        if (!Array.isArray(pair) || pair.length !== 2 || !isVariantTag(pair[0])) {
          return Option.none()
        }
        const inner = hydrateHoldPlan(pair[1], keyedConstructors)
        if (Option.isNone(inner)) return Option.none()
        members.push([pair[0], inner.value])
      }
      return Option.some(
        HoldPlan.ByVariant({
          at: raw['at'] as ReadonlyArray<string>,
          tag: raw['tag'],
          members,
        }),
      )
    }
    case 'Union': {
      if (!Array.isArray(raw['members'])) return Option.none()
      const members: Array<HoldPlan> = []
      for (const m of raw['members']) {
        const inner = hydrateHoldPlan(m, keyedConstructors)
        if (Option.isNone(inner)) return Option.none()
        members.push(inner.value)
      }
      return Option.some(HoldPlan.Union({ members }))
    }
  }
}
