import { Option } from 'effect'
import { expect } from 'vitest'
import { Verdict } from '@doeixd/metakit'

/** Assert `verdict` is `Unknown` for the expected cause, matching its reason and optional obligation. */
export const expectUnknown = <W>(
  verdict: Verdict.Verdict<W>,
  reason: string,
  obligation?: {
    readonly kind?: Verdict.Obligation['kind']
    readonly detail?: string
  },
): void => {
  expect(verdict).toMatchObject({
    _tag: 'Unknown',
    reason: expect.stringContaining(reason),
  })
  if (obligation === undefined || !Verdict.isUnknown(verdict)) return
  expect(Option.isSome(verdict.obligation)).toBe(true)
  if (Option.isSome(verdict.obligation)) {
    if (obligation.kind !== undefined) {
      expect(verdict.obligation.value.kind).toBe(obligation.kind)
    }
    if (obligation.detail !== undefined) {
      expect(verdict.obligation.value.detail).toContain(obligation.detail)
    }
  }
}
