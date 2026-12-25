/** `pnpm mutate packages/metakit/test/soundness-obligations-each.mutations.ts` */
export default [
  {
    name: 'Machine.each reads a machine a caller spread, whose arms hold obligations it did not check',
    edits: [
      {
        file: '../src/machineEach.ts',
        find: "  ownMachine('Machine.each', child)\n",
        replace: '',
      },
    ],
    tests: ['packages/metakit/test/soundness-obligations-each.test.ts'],
  },
]
