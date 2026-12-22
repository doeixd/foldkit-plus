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
    'idle.length === 0 ? ran : 0,',
    'ran,',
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
    'return comparedAny(checked)',
    'return checked >= 0',
  ),
  mutation(
    'a residual compared on no environment is ok',
    'conformance.ts',
    'return { ok: comparedAny(checked), checked, seed }',
    'return { ok: true, checked, seed }',
  ),
  mutation(
    'an untested property is not named',
    'propertyChecks.ts',
    'claims.untested().map(',
    '[...claims.untested()].slice(1).map(',
  ),
  mutation(
    'a language with no cases passes',
    'syntax.ts',
    'if (!comparedAny(reports.length)) {',
    'if (false) {',
  ),
  mutation(
    'a language case with no samples passes',
    'syntax.ts',
    'if (!comparedAny(tc.samples.length)) {',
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
    "if (ok1 || ok2) probes.compared('parent-row-lock')",
    "probes.compared('parent-row-lock')",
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
    'if (ran.untested().length > 0) continue',
    '',
  ),
]
