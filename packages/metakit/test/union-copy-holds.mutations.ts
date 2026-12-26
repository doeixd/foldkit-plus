export default [
  {
    name: 'a copied union owes a value for the field its member leaves out',
    edits: [
      {
        file: '../src/prove/transition.ts',
        find: 'if (source === undefined || takesAbsence(sub.takes, source.absent)) continue',
        replace: 'if (source === undefined || source.flags.length === 0) continue',
      },
    ],
    tests: ['packages/metakit/test/union-copy-holds.test.ts'],
  },
]
