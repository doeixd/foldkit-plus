/**
 * Mutations of `Pairs.commutes` and `Pairs.idempotent` walk reasons and
 * `RewritePolicy.diagnose`, each broken in turn:
 *   `pnpm mutate packages/metakit/test/pairs-walk-reason.mutations.ts`
 */
const commutes = '../src/transitionCommutes.ts'
const reasons = '../src/transitionCommutesReasons.ts'
const policy = '../src/ops/rewritePolicy.ts'
const tests = ['packages/metakit/test/pairs-walk-reason.test.ts']

const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  mutation(
    'verified does not hold its diagnosis',
    policy,
    '    diagnose: (op, claim, foreign) => diagnoseEvidence(evidence, minAssurance, op, claim, foreign),',
    '',
  ),
  mutation(
    'diagnosis ignores the minimum the policy was made with',
    policy,
    '    diagnose: (op, claim, foreign) => diagnoseEvidence(evidence, minAssurance, op, claim, foreign),',
    "    diagnose: (op, claim, foreign) => diagnoseEvidence(evidence, 'claim', op, claim, foreign),",
  ),
  mutation(
    'empty evidence is not distinguished as NoEvidence',
    policy,
    '  if (entries.length === 0) return ClaimRejection.NoEvidence()',
    '  if (false) return ClaimRejection.NoEvidence()',
  ),
  mutation(
    'wrong implementation is not distinguished as WrongImplementation',
    policy,
    '    if (forImpl.length === 0) return ClaimRejection.WrongImplementation()',
    '    if (false) return ClaimRejection.WrongImplementation()',
  ),
  mutation(
    'missing claim is not distinguished as MissingClaim',
    policy,
    '    if (forClaim.length === 0) {',
    '    if (false) {',
  ),
  mutation(
    'insufficient assurance is not distinguished as InsufficientAssurance',
    policy,
    '    if (!forClaim.some(entry => ASSURANCE_RANK[entry.assurance] >= minRank)) {',
    '    if (false) {',
  ),
  mutation(
    'twin definition is not distinguished as WrongDefinition',
    policy,
    '  if (entries.some(entry => Node.foreignName(entry.descriptor) === name)) {',
    '  if (false) {',
  ),
  mutation(
    'WrongOperation drops the attested operation names',
    policy,
    '  const attested = [...new Set(entries.map(entry => Node.foreignName(entry.descriptor)))]',
    '  const attested: ReadonlyArray<string> = []',
  ),
  mutation(
    'no-policy reason drops the fix',
    reasons,
    '; pass rewritePolicy: Expr.RewritePolicy.verified(evidence) (from Conformance.checkOperation) with foreign, or Expr.RewritePolicy.trusted',
    '',
  ),
  mutation(
    'no-binding reason drops the fix',
    reasons,
    '; pass foreign binding ${name} alongside rewritePolicy',
    '',
  ),
  mutation(
    'WrongOperation collapses to generic text',
    reasons,
    "evidence is bound to different operation(s): ${attested.join(', ')}",
    'evidence does not match',
  ),
  mutation(
    'WrongImplementation collapses to generic text',
    reasons,
    'evidence is bound to a different implementation',
    'evidence does not match',
  ),
  mutation(
    'MissingClaim collapses to generic text',
    reasons,
    'does not attest the "${claim}" claim',
    'does not apply the "${claim}" claim',
  ),
  mutation(
    'idempotent drops the claim detail from its walk reason',
    commutes,
    "${detail !== undefined ? `: ${detail}` : ''}",
    '',
  ),
]
