/** `pnpm mutate packages/metakit/test/prover-domain.mutations.ts` */
export default [
  {
    name: 'the domain of an answer is every value the Schema admits',
    edits: [
      {
        file: '../src/abstract/replay.ts',
        find: '    const checked = checkOfType(type, value)',
        replace: '    const checked: ReturnType<WholeCheck> = Result.succeed(value)',
      },
    ],
    tests: ['packages/metakit/test/prover-domain.test.ts'],
  },
  {
    name: 'the domain of an answer takes in a key the Schema does not declare',
    edits: [
      {
        file: '../src/abstract/replay.ts',
        find: '!holdsOnlyDeclared(type, checked.success)',
        replace: 'false',
      },
    ],
    tests: ['packages/metakit/test/prover-domain.test.ts'],
  },
  {
    name: 'the boundary sweeps ask a reader of states outside the domain of its answer',
    edits: [
      {
        file: './support/proverBoundaryCases.ts',
        find: '    states: admitted.filter(within),',
        replace: '    states: admitted,',
      },
    ],
    tests: ['packages/metakit/test/prover-domain.test.ts'],
  },
  {
    name: "a refusal for an operation the host holds no implementation of counts as the goal's failure",
    edits: [
      {
        file: '../src/abstract/replay.ts',
        find: " && value.reason === 'unsupported' && hostLacks.has(value.at))",
        replace: ' && false)',
      },
    ],
    tests: ['packages/metakit/test/checker-false-replayed.test.ts'],
  },
]
