/**
 * Mutations of the two rules over `standing` in `toolingObligations.ts`
 * (answers for one claim; parts of a whole) and of `verify`'s use of the
 * second, each broken in turn (#854):
 *   `pnpm mutate packages/metakit/test/tooling-obligations-evidence.mutations.ts`
 */
const file = '../src/toolingObligations.ts'
const verifyFile = '../src/toolingVerify.ts'
const oneClaim = ['packages/metakit/test/tooling-obligations-evidence.test.ts']
const parts = ['packages/metakit/test/tooling-verify-implementations.test.ts']

const mutation = (name: string, at: string, find: string, replace: string, tests: string[]) => ({
  name,
  edits: [{ file: at, find, replace }],
  tests,
})

export default [
  mutation(
    'the last record for a claim wins',
    file,
    'byKey.set(key, held === undefined ? claim : combineEvidence(held, claim))',
    'byKey.set(key, claim)',
    oneClaim,
  ),
  mutation(
    'a refutation ranks with the mildest negative answer',
    file,
    "Refuted: () => ({ kind: 'negative', rank: 3 }),",
    "Refuted: () => ({ kind: 'negative', rank: 0 }),",
    oneClaim,
  ),
  mutation(
    'a failed test is positive evidence',
    file,
    ": { kind: 'negative', rank: 2 },",
    ": { kind: 'evidence', rank: 1 },",
    oneClaim,
  ),
  mutation(
    'for one claim, evidence outranks a negative answer',
    file,
    'kinds: { negative: 2, evidence: 1, open: 0 }, evidence: 1 }',
    'kinds: { negative: 0, evidence: 1, open: 0 }, evidence: 1 }',
    oneClaim,
  ),
  mutation(
    'for one claim, the weakest evidence wins',
    file,
    'kinds: { negative: 2, evidence: 1, open: 0 }, evidence: 1 }',
    'kinds: { negative: 2, evidence: 1, open: 0 }, evidence: -1 }',
    oneClaim,
  ),
  mutation(
    'for one claim, an unknown outranks evidence',
    file,
    'kinds: { negative: 2, evidence: 1, open: 0 }, evidence: 1 }',
    'kinds: { negative: 2, evidence: 1, open: 1 }, evidence: 1 }',
    oneClaim,
  ),
  mutation(
    'an allowed unknown stands with one a run may not leave open',
    file,
    'rank: Option.isNone(allowedReason) ? 1 : 0 }),',
    'rank: Option.isNone(allowedReason) ? 1 : 1 }),',
    [...oneClaim, ...parts],
  ),
  mutation(
    'of two equal answers for one claim the one held stays',
    file,
    'compare(forOneClaim, next.status, held.status) >= 0 ? next : held',
    'compare(forOneClaim, next.status, held.status) > 0 ? next : held',
    oneClaim,
  ),
  mutation(
    'for a whole, the strongest evidence wins',
    file,
    'kinds: { negative: 2, open: 1, evidence: 0 }, evidence: -1 }',
    'kinds: { negative: 2, open: 1, evidence: 0 }, evidence: 1 }',
    parts,
  ),
  mutation(
    'for a whole, evidence outranks an unknown',
    file,
    'kinds: { negative: 2, open: 1, evidence: 0 }, evidence: -1 }',
    'kinds: { negative: 2, open: 0, evidence: 1 }, evidence: -1 }',
    parts,
  ),
  mutation(
    'for a whole, an unknown outranks a negative answer',
    file,
    'kinds: { negative: 2, open: 1, evidence: 0 }, evidence: -1 }',
    'kinds: { negative: 1, open: 2, evidence: 0 }, evidence: -1 }',
    parts,
  ),
  mutation(
    'verify takes the first failing implementation, else the first',
    verifyFile,
    "push('transition-spec', 'contract:implements', implStatuses.reduce(conjoinClaimStatus))",
    "push('transition-spec', 'contract:implements', implStatuses.find(s => claimFails(s, strict)) ?? implStatuses[0]!)",
    parts,
  ),
]
