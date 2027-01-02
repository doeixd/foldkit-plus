/**
 * Mutation spec for capped mutant runs and per-case mutants:
 * `pnpm mutate packages/metakit/test/mutant-sample.mutations.ts`.
 */
const tests = [
  'packages/metakit/test/mutant-sample.test.ts',
  'examples/metakit/test/tictactoe2x2-mutants.test.ts',
]

export default [
  {
    name: 'the sample ignores the strata',
    edits: [
      {
        file: '../src/mutantSample.ts',
        find: 'const key = stratum(item)',
        replace: "const key = ''",
      },
    ],
    tests,
  },
  {
    name: 'the sample ignores the seed',
    edits: [
      {
        file: '../src/mutantSample.ts',
        find: 'const next = generator(seed)',
        replace: 'const next = generator(1)',
      },
    ],
    tests,
  },
  {
    name: 'a machine cap keeps the first N in generation order',
    edits: [
      {
        file: '../src/mutantMachine.ts',
        find: 'const kept = sampleCapped(mutants, maxMutants, seed, m =>',
        replace: 'const kept = mutants.slice(0, maxMutants).filter(m =>',
      },
    ],
    tests,
  },
  {
    name: 'a machine cap draws without regard to the arm',
    edits: [
      {
        file: '../src/mutantMachine.ts',
        find: "MutantLocation.$is('MachineArm')(m.location) ? m.location.arm : '',",
        replace: "'',",
      },
    ],
    tests,
  },
  {
    name: 'a machine set reports another seed than it drew with',
    edits: [
      {
        file: '../src/mutantMachine.ts',
        find: 'skippedByCap, seed }',
        replace: 'skippedByCap, seed: 0 }',
      },
    ],
    tests,
  },
  {
    name: 'a case mutant is named for no phase',
    edits: [
      {
        file: '../src/mutantTransition.ts',
        find: 'MutantLocation.Case({ index: found.index, to: found.to, nodePath })',
        replace: "MutantLocation.Case({ index: found.index, to: '', nodePath })",
      },
    ],
    tests,
  },
  {
    name: 'a case mutant leaves the writes that read the case as written',
    edits: [
      {
        file: '../src/mutantTransition.ts',
        find: 'replaceTerm(nodeOf(write.value), term, next),',
        replace: 'nodeOf(write.value),',
      },
    ],
    tests,
  },
  {
    name: 'a guard mutant reaches into the cases',
    edits: [
      {
        file: '../src/mutantCases.ts',
        find: 'masked = replaceTerm(masked, term, placeholder)',
        replace: 'masked = masked',
      },
    ],
    tests,
  },
  {
    name: 'a capped report does not say it was capped',
    edits: [
      {
        file: '../src/mutantReportFormat.ts',
        find: 'summary.truncated ? ` (capped:',
        replace: 'false ? ` (capped:',
      },
    ],
    tests,
  },
]
