/**
 * `Tooling.explain` asks of a transition what `Sql.toUpdate` asks (#718):
 * each mutation drops the question, asks it of every target, or asks it
 * without the caller's policy.
 * `pnpm mutate packages/metakit/test/sql-718-readiness.mutations.ts`.
 */
const test = 'packages/metakit/test/sql-718-readiness.test.ts'

export default [
  {
    name: 'readiness does not ask about the UPDATE',
    edits: [
      {
        file: '../src/toolingAnalysis.ts',
        find: '  unsupported.push(...updateReadiness(entry, target))\n',
        replace: '',
      },
    ],
    tests: [test],
  },
  {
    name: 'readiness asks without the policy',
    edits: [
      {
        file: '../src/sql.ts',
        find: "): ReadinessTarget => {\n  const total = totalUnder(readerOptions(options, 'implementations'))\n",
        replace:
          "): ReadinessTarget => {\n  const total = totalUnder({ ...readerOptions(options, 'implementations'), rewritePolicy: undefined })\n",
      },
    ],
    tests: [test],
  },
  {
    name: 'readiness of the UPDATE reads every path as a state column',
    edits: [
      {
        file: '../src/sqlStatements.ts',
        find: '    lowerStep(transition, front, {\n      dialect,\n      rowPrefix: wholeEnv,\n',
        replace: '    lowerStep(transition, front, {\n      dialect,\n      rowPrefix: stateRow,\n',
      },
    ],
    tests: [test],
  },
  {
    name: 'readiness of the UPDATE asks of a target that is not SQL',
    edits: [
      {
        file: '../src/toolingAnalysis.ts',
        find: '        Match.orElse(() => []),\n      ),\n',
        replace:
          "        Match.orElse(() => [{ path: 'update', kind: 'unsupported-node' as const, detail: '' }]),\n      ),\n",
      },
    ],
    tests: [test],
  },
]
