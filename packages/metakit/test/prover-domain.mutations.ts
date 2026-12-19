/** `pnpm mutate packages/metakit/test/prover-domain.mutations.ts` */
export default [
  {
    name: 'the domain of an answer is every value the Schema admits',
    edits: [
      {
        file: '../src/abstract/replay.ts',
        find: '  return value => checkOfType(type, value)\n}',
        replace: '  return value => Result.succeed(value)\n}',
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
