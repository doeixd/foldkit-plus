/**
 * Mutations of the temporal fixes of W12 item 80(d):
 *   `pnpm mutate packages/metakit/test/soundness-temporal-audit.mutations.ts`
 */
const tests = ['packages/metakit/test/soundness-temporal-audit.test.ts']

export default [
  {
    name: 'B4: whether every start was taken is asked of the option again',
    edits: [
      {
        file: '../src/temporalBfs.ts',
        find: `    startsExhaustive = from.length <= bounds.maxStarts`,
        replace: `    startsExhaustive = (options?.from ?? from).length <= bounds.maxStarts`,
      },
    ],
    tests,
  },
  {
    name: 'B4: the arms are read from the option again',
    edits: [
      {
        file: '../src/temporalBfs.ts',
        find: `    for (const arm of optArms) {`,
        replace: `    for (const arm of options?.arms ?? optArms) {`,
      },
    ],
    tests,
  },
  {
    name: 'B4: the refused invariants are read again',
    edits: [
      {
        file: '../src/temporalBfs.ts',
        find: `  if (invariantsAre === 'refused' && givenInvariants !== undefined) {`,
        replace: `  if (invariantsAre === 'refused' && (options?.invariants ?? givenInvariants) !== undefined) {`,
      },
    ],
    tests,
  },
]
