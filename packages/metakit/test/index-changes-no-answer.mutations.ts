/**
 * `pnpm mutate packages/metakit/test/index-changes-no-answer.mutations.ts`:
 * an operator that asks of a plain list what it does not ask of a keyed one,
 * or the other way round.
 */
const tests = ['packages/metakit/test/index-changes-no-answer.test.ts']

export default [
  {
    name: "a move refuses another row's infinite key in a plain list alone",
    edits: [
      {
        file: '../src/ops/arrOps.ts',
        find: "refusedForEquality('arr.move', key) ?? isOp",
        replace: "refusedForSet('arr.move', key) ?? isOp",
      },
    ],
    tests,
  },
  {
    name: 'a move in a plain list takes NaN for a key that matches none',
    edits: [
      {
        file: '../src/ops/arrOps.ts',
        find: "refusedForEquality('arr.move', key) ?? isOp.evaluate([key, keyValue])",
        replace: 'key === keyValue',
      },
    ],
    tests,
  },
]
