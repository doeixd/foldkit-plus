/** What apartness answers: a verdict with the receipt of what decided it, and how one is read from the other. */
import { Option } from 'effect'
import type { LeftAlone, Receipt } from './ops/factSource.js'
import * as Verdict from './verdict.js'

/** Apartness result paired with its `Receipt`. */
export interface ApartResult {
  readonly verdict: Verdict.Verdict<never>
  readonly receipt: Receipt
}

export const emptyReceipt: Receipt = { assumptions: [], applied: [], leftAlone: [] }

export const mergeReceipts = (a: Receipt, b: Receipt): Receipt => ({
  assumptions: [...a.assumptions, ...b.assumptions],
  applied: [...a.applied, ...b.applied],
  leftAlone: [...a.leftAlone, ...b.leftAlone],
})

const OBLIGATION_KIND: Readonly<Record<LeftAlone['reason'], Verdict.Obligation['kind']>> = {
  'missing-env': 'missing-env',
  'fact-unknown': 'imprecise',
  'missing-implementation': 'unsupported',
  'unverified-claim': 'imprecise',
  'no-schema': 'imprecise',
  'may-refuse': 'refused',
  opaque: 'opaque',
}

export const obligationFrom = (leftAlone: ReadonlyArray<LeftAlone>): Verdict.Obligation => {
  const hit = leftAlone.find(item => Option.isSome(item.obligation))
  if (hit !== undefined && Option.isSome(hit.obligation)) return hit.obligation.value
  const first = leftAlone[0]
  return first === undefined
    ? { kind: 'imprecise', detail: 'region test remained open' }
    : { kind: OBLIGATION_KIND[first.reason], detail: first.detail }
}

export const evidenceFromReceipt = (receipt: Receipt): Verdict.ProofEvidence => {
  for (const entry of receipt.applied) {
    if (entry._tag === 'Fact' && Option.isSome(entry.evidence)) return entry.evidence.value
  }
  return receipt.applied.length === 0 ? Verdict.Proved('concrete') : Verdict.Proved('zone')
}

export const concreteTrue: ApartResult = {
  verdict: Verdict.True(Option.some(Verdict.Proved('concrete'))),
  receipt: emptyReceipt,
}
export const meetsFalse: ApartResult = { verdict: Verdict.False(), receipt: emptyReceipt }
export const unknownImprecise = (detail: string): ApartResult => ({
  verdict: Verdict.Unknown(detail, Option.some({ kind: 'imprecise', detail })),
  receipt: emptyReceipt,
})
