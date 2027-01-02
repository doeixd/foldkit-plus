/** What `global-marks.test.ts` catches. Run with `pnpm mutate packages/metakit/test/global-marks.mutations.ts`. */
const tests = ['packages/metakit/test/global-marks.test.ts']
const edit = (file: string, find: string, replace: string) => ({
  file: `../src/${file}`,
  find,
  replace,
})
const kinds = "return kind === 'term' || kind === 'path'"
const carries = (mark: string): string =>
  `(typeof value === 'object' && value !== null && ${mark} in value)`

export default [
  {
    name: 'a value that carries the mark of a term is one',
    edits: [edit('term.ts', kinds, `${kinds} || ${carries('ExprTypeId')}`)],
    tests,
  },
  {
    name: 'a value that carries the mark of a path is one',
    edits: [
      edit('term.ts', kinds, `${kinds} || ${carries('PathTypeId')}`),
      edit(
        'term.ts',
        "madeAs(value) === 'path'",
        `madeAs(value) === 'path' || ${carries('PathTypeId')}`,
      ),
    ],
    tests,
  },
  {
    name: 'a value that carries the mark of a keyed table is one',
    edits: [
      edit(
        'loweredTable.ts',
        'value is KeyedTable => readerOf(value) !== undefined',
        'value is KeyedTable => claimsTable(value)',
      ),
    ],
    tests,
  },
]
