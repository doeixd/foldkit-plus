/**
 * Mutation spec for the one list of evaluation's refusal reasons and a
 * prover's blame of an `Evaluation` refusal (#898, W12 item 79 F).
 * `pnpm mutate packages/metakit/test/refusal-blame.mutations.ts`.
 */
export default [
  {
    name: 'the list of reasons loses one: the history wire refuses a recorded refusal',
    edits: [{ file: '../src/refusalReasons.ts', find: "  'ambiguous',\n", replace: '' }],
    tests: ['packages/metakit/test/why-wire.test.ts'],
  },
  {
    name: 'the migration prover stops counting an Evaluation refusal',
    edits: [
      {
        file: '../src/prove/migration.ts',
        find: "return breaksClaim('MigrationNeverRefuses', ran.failure.why)",
        replace: "return breaksClaim('TransitionKeepsSchema', ran.failure.why)",
      },
    ],
    tests: ['packages/metakit/test/refusal-blame.test.ts'],
  },
]
