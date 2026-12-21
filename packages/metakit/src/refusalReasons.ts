/**
 * The reasons evaluation declines to answer for, written once (`docs/semantics.md`,
 * "Precedence & Evaluation Order"). Evaluation's `Refusal` (`nodeOps.ts`), the
 * lowered runtime's (`loweredBase.ts`) and the history wire's schema of a
 * recorded refusal (`historyWire.ts`) each take their reason from this list,
 * so a reason added here reaches all three. It imports nothing, so a page that
 * runs a lowered step can name it.
 */
export const RefusalReasons = [
  'unsafe-integer',
  'non-finite',
  'ill-typed',
  'unmatched',
  'unportable',
  'unsupported',
  'failed',
  'duplicate-key',
  'ambiguous',
] as const

export type RefusalReason = (typeof RefusalReasons)[number]
