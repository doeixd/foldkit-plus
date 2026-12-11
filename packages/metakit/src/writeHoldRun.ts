/**
 * Runtime-only write-hold helpers (`holdWrite`, `plainHeld`, `readFieldHold`).
 * Kept separate from `writeHolds.ts` so stepping or loading pre-assembled
 * transitions (`stepAlone`, `load`, `counterLoaded`) and `ops/rec` never pull
 * in `HoldPlan` compilation or reconstruction.
 */
import { Option } from 'effect'
import * as Node from './node.js'
import { FieldHoldKey } from './nodeKey.js'
import { isHeldList, readable } from './pathStore.js'
import type { VariantTag } from './transitionShape.js'
import type { HoldPlan, HoldPlanDescriptor } from './writeHolds.js'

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
  /** The whole hold plan `hold` runs, which `Compile` lowers so the page holds what the step holds. */
  readonly held?: HoldPlan | undefined
  readonly hold: (value: unknown, previous?: unknown, state?: unknown, absent?: boolean) => unknown
  readonly shift?: ((prefix: ReadonlyArray<string>) => WriteHolds) | undefined
}

/**
 * The ONE runtime hold metadata attached to a `rec.make` `FieldSpec` tuple
 * under `FieldHoldKey`. Carries `hold` (derived from `HoldPlan`), the canonical
 * `descriptor` (read identically by `Node.key`, `Equal.equals`, `Artifact.fingerprint`,
 * and the artifact codec), and top-level `field`/`structured` for direct keyed
 * fields that `Compile` lowers directly.
 */
export interface FieldHoldMeta {
  readonly hold: (value: unknown) => unknown
  readonly plan: HoldPlan
  readonly descriptor: HoldPlanDescriptor
  readonly field?: string
  readonly structured?: boolean
}

export const isPlainRecord = (value: unknown): value is Readonly<Record<string, unknown>> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const proto: unknown = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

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
  const raw = readable(planned)
  const kept = rebuildList(raw, inner)
  if (Node.isRefusal(kept)) return kept
  if (Object.is(inner, kept)) return held
  return Option.isOption(planned) && Object.is(raw, kept) ? planned : Option.fromNullOr(kept)
}

/**
 * Convert a held runtime value (`Option`, `HeldList`, `Set`, array, plain
 * object) into a plain JSON-domain literal value (`Node.Lit`). The write-side
 * hold plan rebuilds every held form from the Schema when stepped.
 */
export const plainHeld = (value: unknown): unknown => {
  if (Option.isOption(value)) {
    const inner = readable(value)
    return inner === null ? null : plainHeld(inner)
  }
  if (isHeldList(value)) return value.toArray().map(plainHeld)
  if (value instanceof Set) return [...value].map(plainHeld)
  if (Array.isArray(value)) return value.map(plainHeld)
  if (isPlainRecord(value)) {
    return Object.fromEntries(
      Object.entries(value).flatMap(([key, each]) =>
        each === undefined ? [] : [[key, plainHeld(each)] as const],
      ),
    )
  }
  return value
}

/** Read the live `FieldHoldMeta` attached to a `rec.make` field spec tuple, if any. */
export const readFieldHold = (spec: unknown): FieldHoldMeta | undefined => {
  if (typeof spec !== 'object' || spec === null || !(FieldHoldKey in spec)) return undefined
  const meta: unknown = Reflect.get(spec, FieldHoldKey)
  if (
    typeof meta === 'object' &&
    meta !== null &&
    'hold' in meta &&
    typeof meta.hold === 'function'
  ) {
    return meta as FieldHoldMeta
  }
  return undefined
}
