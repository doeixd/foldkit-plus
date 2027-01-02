/** W12 item 24, row 266 D: `pnpm mutate packages/metakit/test/kept-shapes.mutations.ts` */
const tests = ['packages/metakit/test/kept-shapes.test.ts']

export default [
  {
    name: 'a filter steps by the first row change of a commit only',
    edits: [
      {
        file: '../src/keptOperators.ts',
        find: '      for (const delta of deltas) cur = stepFilterOne(cur, delta, out)',
        replace:
          '      for (const delta of deltas.slice(0, 1)) cur = stepFilterOne(cur, delta, out)',
      },
    ],
    tests,
  },
  {
    name: 'a group that falls to no members stays in the output',
    edits: [
      {
        file: '../src/keptGroup.ts',
        find: '    if (nextBucket === undefined || nextBucket.size === 0) {',
        replace: '    if (nextBucket === undefined) {',
      },
    ],
    tests,
  },
  {
    name: 'a first-k sort steps by the first row change of a commit only',
    edits: [
      {
        file: '../src/keptOperators.ts',
        find: '      for (const delta of deltas) cur = stepSortOne(cur, delta, out)',
        replace: '      for (const delta of deltas.slice(0, 1)) cur = stepSortOne(cur, delta, out)',
      },
    ],
    tests,
  },
]
