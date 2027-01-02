/**
 * Each bounded check made to pass on a claim it compared on nothing:
 *   `pnpm mutate packages/metakit/test/compared-cases.mutations.ts`
 */
const tests = ['packages/metakit/test/compared-cases.test.ts']

const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})

export default [
  mutation('no cases count as some', 'comparedCases.ts', 'cases > 0', 'cases >= 0'),
  mutation(
    'Held is made over no runs',
    'temporalWalk.ts',
    'if (!comparedAny(args.runs)) {',
    'if (false) {',
  ),
  mutation(
    'a pair one step of which never ran is held',
    'pairs.ts',
    'const arms = claimOf([first, second])',
    'const arms = claimOf([first, second])\n  arms.compared(1)',
  ),
  mutation(
    'a pair counts the cases drawn, not those that ran',
    'pairs.ts',
    'if (stepped.length > 0) ran += 1',
    'ran += 1',
  ),
  mutation(
    'an unwitnessed walk reads as broken in a report',
    'temporalReport.ts',
    '    Unwitnessed: ({ seed, reason }) => WalkResult.Unwitnessed({ seed, reason }),',
    '    Unwitnessed: ({ seed, reason }) =>\n      WalkResult.Broken({ seed, interleaving: [], minimal: [], reason }),',
  ),
  mutation(
    'a law that checked nothing succeeds',
    'passes/laws.ts',
    'const claim = claimOf(cases)',
    'const claim = claimOf([...cases, cases[0]!])\n  claim.compared(cases.length)',
  ),
  mutation(
    'a residual compared on no environment is ok',
    'conformance.ts',
    "if (judged) claim.excuse(1, 'the judge decided none of the environments')",
    'claim.compared(0)',
  ),
  mutation(
    'an untested property is not named',
    'propertyChecks.ts',
    '[...counts].flatMap(',
    '[...counts].slice(2).flatMap(',
  ),
  mutation(
    'a language case with no samples passes',
    'syntax.ts',
    'if (claim.casesOf(at) === 0) {',
    'if (false) {',
  ),
  mutation(
    'a transaction race no writer committed counts as raced',
    'storeCheck.ts',
    'if (readSeeded && (ok1 || ok2) && after !== undefined) {',
    'if (true) {',
  ),
  mutation(
    'a race that read no seeded row counts as raced',
    'storeCheck.ts',
    'if (readSeeded && (ok1 || ok2) && after !== undefined) {',
    'if (ok1 || ok2) {',
  ),
  mutation(
    'a parent race no writer committed counts as raced',
    'storeCheck.ts',
    'if (ok1 || ok2) locks.compared(0)',
    'locks.compared(0)',
  ),
  mutation(
    'a history with no steps passes whatever its start',
    'historyReplay.ts',
    'snapshot.entries.length === 0 &&',
    'false &&',
  ),
  mutation(
    'an indexed walk discharges an obligation over a transition that never ran',
    'toolingVerifyWitness.ts',
    'if (Result.isFailure(claim.settle())) continue',
    '',
  ),
]
