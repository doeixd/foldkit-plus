/** `pnpm mutate packages/metakit/test/soundness-obligations-each.mutations.ts` */
export default [
  {
    name: 'Machine.each reads a child transition whose obligations it did not check',
    edits: [
      {
        file: '../src/machineEach.ts',
        find: 'const transition = ownTransition(given)',
        replace: 'const transition = given',
      },
    ],
    tests: ['packages/metakit/test/soundness-obligations-each.test.ts'],
  },
]
