const tests = ['packages/metakit/test/read-text-agrees.test.ts']

export default [
  {
    name: 'evaluation gives a patched list with its other rows as they are stored',
    edits: [
      {
        file: '../src/ops/eval.ts',
        find: ': enterHeld(copy, source, reads)',
        replace: ': copy',
      },
    ],
    tests,
  },
  {
    name: 'a page gives a patched list with its other rows as they are stored',
    edits: [
      {
        file: '../src/compileNode.ts',
        find: "(rows.fold.id !== 'keep' && rows.fold.id !== 'patch') || takes === 'state'",
        replace: "rows.fold.id !== 'keep' || takes === 'state'",
      },
    ],
    tests,
  },
]
