const tests = ['packages/metakit/test/keyed-prior-projection.test.ts']

export default [
  {
    name: 'reference probes the raw incoming key',
    edits: [
      {
        file: '../src/writeHolds.ts',
        find: 'const candidate = project === undefined ? row : project(row, hold)',
        replace: 'const candidate = row',
      },
    ],
    tests,
  },
  {
    name: 'compiled writer probes the raw incoming key',
    edits: [
      {
        file: '../src/loweredRows.ts',
        find: 'const candidate = index.project === undefined ? row : index.project(row, hold)',
        replace: 'const candidate = row',
      },
    ],
    tests,
  },
  {
    name: 'key projection reads an accessor before an earlier refusal',
    edits: [
      {
        file: '../src/placeBefore.ts',
        find: 'if (!dataOnly(selection)) return undefined',
        replace: '',
      },
    ],
    tests,
  },
]
