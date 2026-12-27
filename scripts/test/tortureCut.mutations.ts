/** A cut-off torture run's summary, broken in turn: `pnpm mutate scripts/test/tortureCut.mutations.ts`. */
const edit = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../torture-cut.mjs', find, replace }],
  tests: ['scripts/test/tortureCut.test.ts'],
})

export default [
  {
    name: 'the runner of the long file is given one that is not there',
    edits: [
      {
        file: '../../.github/workflows/ci.yml',
        find: 'long=packages/guard/test/torture-rules.test.ts',
        replace: 'long=packages/guard/test/torture-gone.test.ts',
      },
    ],
    tests: ['scripts/test/tortureCut.test.ts'],
  },
  edit('the colours of a runner hide the file lines', 'stripVTControlCharacters(log)', 'log'),
  edit('a file that ended is listed as not', '!ended.has(file)', 'true'),
  edit(
    'what had failed is left out',
    "...list('Tests that had failed by then, their errors not yet printed:', failed),",
    '',
  ),
]
