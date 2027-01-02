/**
 * One part of a claim hidden behind another, in the count and in each checker:
 *   `pnpm mutate packages/metakit/test/claim-parts.mutations.ts`
 */
const mutation = (
  name: string,
  file: string,
  find: string,
  replace: string,
  test = 'claim-parts',
) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests: [`packages/metakit/test/${test}.test.ts`],
})

export default [
  mutation(
    'a claim settles with a part no case compared',
    'comparedCases.ts',
    'return empty.length < named.length && excused.length === empty.length',
    'return empty.length < named.length',
  ),
  mutation(
    'a claim settles with every part excused',
    'comparedCases.ts',
    'return empty.length < named.length && excused.length === empty.length',
    'return excused.length === empty.length',
  ),
  mutation(
    'an excused part loses its reason',
    'comparedCases.ts',
    'return reason === undefined ? [] : [{ part, reason }]',
    "return reason === undefined ? [] : [{ part, reason: '' }]",
  ),
  mutation(
    'a report passes over a claim that did not settle',
    'comparedCases.ts',
    'claims.every(claim =>',
    'claims.some(claim =>',
  ),
  mutation(
    'both sides of an identity are counted as one',
    'ops/lawEquations.ts',
    'if (checked.success.length > 0) shown.push(at)',
    'if (checked.success.length > 0) shown.push(0, 1)',
  ),
  mutation(
    'each argument of a monotone claim is counted as the first',
    'ops/lawEquations.ts',
    'if (ok) return Result.succeed([directed.indexOf(pos)])',
    'if (ok) return Result.succeed(directed.map((_, at) => at))',
  ),
  mutation(
    'one call is two orders of equal arguments',
    'ops/lawEquations.ts',
    'if (sameLawAnswer(a, b)) return nothing',
    '',
  ),
  mutation(
    'a monotone property counts one argument for each',
    'propertyChecks.ts',
    '{ monotone: properties.monotone.map((_, index) => `argument ${index}`) }',
    "{ monotone: ['some argument', ...properties.monotone.slice(2).map(String)] }",
  ),
  mutation(
    'a solver that decided nothing is not named',
    'conformanceLowerings.ts',
    'if (Verdict.isUnknown(verdict) || unread === true) continue',
    'if (unread === true) continue',
  ),
  mutation(
    'a kind with no reaching mutant counts as caught',
    'mutantCalibrate.ts',
    'claim.excuse(at, k.notReachingReason.value)',
    'claim.compared(at)',
  ),
  mutation(
    'a law is held of a case given no environment',
    'passes/laws.ts',
    'const claim = claimOf(cases)',
    'const claim = claimOf(cases.filter(({ envs }) => envs.length > 0))',
  ),
  mutation(
    'a trace of a stopped run passes over its witnesses',
    'passes/laws.ts',
    'if (idle === undefined) return',
    'if (idle === undefined || Result.isFailure(run.result)) return',
    'law-trace-front',
  ),
  mutation(
    'one step of a pair counts for two of one transition',
    'pairs.ts',
    'if (stepped.includes(stepB)) arms.compared(1)',
    'if (stepped.length > 0) arms.compared(1)',
  ),
  mutation(
    'one send counts for every place its transition has in an obligation',
    'toolingVerifyWitness.ts',
    'if (at >= 0) claim.compared(at)',
    'walkObl.over.forEach((of, place) => of === arm && claim.compared(place))',
  ),
  mutation(
    'a call the reference host left out is not refused',
    'hostLaw.ts',
    'if (unanswered !== undefined) {',
    'if (false) {',
    'host-batch-security',
  ),
]
