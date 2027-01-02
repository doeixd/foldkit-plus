/** `pnpm mutate packages/metakit/test/kept-operand.mutations.ts` */
export default [
  {
    name: 'a residual of a chosen list keeps one arm for both',
    edits: [
      {
        file: '../src/ops/residualize.ts',
        find: 'then: keptRead(branch.then, visit(branch.then, env, thenFacts, true, waits)),',
        replace:
          'then: keptRead(branch.otherwise, visit(branch.otherwise, env, thenFacts, true, waits)),',
      },
    ],
    tests: ['packages/metakit/test/kept-operand.test.ts'],
  },
]
