const tests = ['packages/metakit/test/entry-observed.test.ts']
export default [
  {
    name: 'option conversion forgets supplied keys',
    edits: [
      {
        file: '../src/loweredObservedTable.ts',
        find: "if (reader?.kind === 'entries') return reader.rebuild(prior, rows)",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'removal uses entry keys as field values',
    edits: [
      {
        file: '../src/loweredObservedTable.ts',
        find: "if (reader?.kind === 'entries')\n    throw new Error('[metakit] applyObserved: no declared key for explicit entries')",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a field plan trusts an entry label',
    edits: [
      {
        file: '../src/loweredTable.ts',
        find: "(reader?.kind === 'table' || reader?.kind === 'held')",
        replace: 'reader !== undefined',
      },
    ],
    tests,
  },
  {
    name: 'observed plans assume all tables match',
    edits: [
      {
        file: '../src/loweredObservedTable.ts',
        find: 'const matches = table && indexedBy(value, by)',
        replace: 'const matches = table',
      },
    ],
    tests,
  },
  {
    name: 'observed plans rebuild even a matching table',
    edits: [
      {
        file: '../src/loweredObservedTable.ts',
        find: 'const matches = table && indexedBy(value, by)',
        replace: 'const matches = false',
      },
    ],
    tests,
  },
  {
    name: 'a selector plan accepts a different shape',
    edits: [
      {
        file: '../src/loweredObservedTable.ts',
        find: 'shape !== undefined && sameSelector(shape, by)',
        replace: 'shape !== undefined',
      },
    ],
    tests,
  },
]
