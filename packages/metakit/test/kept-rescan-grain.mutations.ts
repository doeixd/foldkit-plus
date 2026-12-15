/** W12 item 24, row 266 B: `pnpm mutate packages/metakit/test/kept-rescan-grain.mutations.ts` */
const tests = ['packages/metakit/test/kept-rescan-grain.test.ts']

export default [
  {
    name: "a group's change re-reads every group's fold",
    edits: [
      {
        file: '../src/keptGroup.ts',
        find: '      const prevFold = folds.get(gKey)\n',
        replace:
          '      folds.forEach(each => foldOutcome(each))\n      const prevFold = folds.get(gKey)\n',
      },
    ],
    tests,
  },
  {
    name: "a child's change re-reads every parent's fold",
    edits: [
      {
        file: '../src/keptJoinState.ts',
        find: '    const fState = joinKey === null ? undefined : childFolds.get(joinKey)\n',
        replace:
          '    childFolds.forEach(each => foldOutcome(each))\n    const fState = joinKey === null ? undefined : childFolds.get(joinKey)\n',
      },
    ],
    tests,
  },
]
