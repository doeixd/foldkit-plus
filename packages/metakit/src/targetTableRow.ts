/**
 * Inspectable tagged operator table rows (`Row.lower`, `Row.refuse`,
 * `Row.match`, `Row.isLower`, `Row.isRefused`).
 */
import { Match, Option } from 'effect'

/** A row that lowers an operator, carrying an optional versioned cache identity. */
export interface LowerRow<Fn> {
  readonly _tag: 'Lower'
  readonly lower: Fn
  readonly identity: Option.Option<string>
}

/** A row that unconditionally refuses an operator with a static diagnostic reason. */
export interface RefusedRow {
  readonly _tag: 'Refuse'
  readonly reason: string
  readonly fix: Option.Option<string>
}

/** Tagged operator row: either a lowering function or an explicit static refusal. */
export type Row<Fn = unknown> = LowerRow<Fn> | RefusedRow

/** Construct a `Lower` row with an optional non-empty versioned cache identity. */
export const lower = <Fn>(lowerFn: Fn, identity?: string): LowerRow<Fn> => {
  if (identity !== undefined && identity.trim().length === 0) {
    throw new Error('[metakit/targetTable] Row.lower: identity must be a non-empty string')
  }
  return Object.freeze({
    _tag: 'Lower',
    lower: lowerFn,
    identity: identity === undefined ? Option.none() : Option.some(identity),
  })
}

/** Construct a `Refuse` row with a non-empty static diagnostic reason and optional fix. */
export const refuse = (reason: string, fix?: string): RefusedRow => {
  if (reason.trim().length === 0) {
    throw new Error('[metakit/targetTable] Row.refuse: reason must be a non-empty string')
  }
  if (fix !== undefined && fix.trim().length === 0) {
    throw new Error('[metakit/targetTable] Row.refuse: fix must be a non-empty string')
  }
  return Object.freeze({
    _tag: 'Refuse',
    reason,
    fix: fix === undefined ? Option.none() : Option.some(fix),
  })
}

/** Exhaustive matcher over a tagged operator row. */
export const match = <Fn, A, B = A>(
  row: Row<Fn>,
  cases: {
    readonly Lower: (row: LowerRow<Fn>) => A
    readonly Refuse: (row: RefusedRow) => B
  },
) => Match.valueTags(row, cases)

/** Type guard for a `LowerRow`. */
export const isLower = <Fn>(row: Row<Fn>): row is LowerRow<Fn> => row._tag === 'Lower'

/** Type guard for a `RefusedRow`. */
export const isRefused = <Fn>(row: Row<Fn>): row is RefusedRow => row._tag === 'Refuse'
