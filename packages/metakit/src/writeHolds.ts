/**
 * Where a written value holds a keyed list (`Holds`, which `holdsOf` reads
 * once from the state Schema), and the step's use of it (`hold`): a list
 * written there is held by its key as `Keyed.make` holds one, so a state
 * entered whole with an empty list of rows in it holds that list keyed as a
 * start would. It reads no Schema, so a step keeps none. The plan is data a
 * lowering prints too (`compileLower.ts`), so a page's step holds the same
 * lists by the same keys.
 */
import * as Node from './node.js'
import { isHeldList } from './pathStore.js'
import type { VariantTag } from './transitionShape.js'

/**
 * Where a value holds keyed lists: one itself, by its key field, with the
 * function that holds rows by that key (so a step of a page with no keyed
 * list loads none of them), some of its fields, or the fields of each
 * variant.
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

/** What a write records of where its value holds keyed lists or declared sets: the keyed plan (where any), and `hold`, which the step calls. */
export interface WriteHolds {
  readonly plan?: Holds | undefined
  readonly hold: (value: unknown, previous?: unknown) => unknown
}

/** `value` with each plain list where `holds` says a keyed list is held by its key; a refusal of a key two rows hold. */
export const hold = (value: unknown, holds: Holds): unknown => {
  switch (holds._tag) {
    case 'Keyed':
      return Array.isArray(value) ? holds.keyed(value) : value
    case 'Fields':
      return holdFields(value, holds.fields)
    case 'Variants': {
      if (value === null || typeof value !== 'object') return value
      const tag = (value as Readonly<Record<string, unknown>>)[holds.tag]
      const member = holds.members.find(([each]) => Object.is(each, tag))
      return member === undefined ? value : hold(value, member[1])
    }
  }
}

const holdFields = (value: unknown, fields: ReadonlyArray<readonly [string, Holds]>): unknown => {
  if (value === null || typeof value !== 'object' || Array.isArray(value) || isHeldList(value)) {
    return value
  }
  const record = value as Readonly<Record<string, unknown>>
  let next: Record<string, unknown> | undefined
  for (const [field, holds] of fields) {
    if (!Object.hasOwn(record, field)) continue
    const kept = hold(record[field], holds)
    if (Node.isRefusal(kept)) return kept
    if (kept === record[field]) continue
    next ??= { ...record }
    next[field] = kept
  }
  return next ?? record
}
