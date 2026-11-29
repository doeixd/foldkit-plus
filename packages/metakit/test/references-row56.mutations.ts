const tests = ['packages/metakit/test/references-row56.test.ts']

export default [
  {
    name: 'a list of operation pairs takes an operation listed twice',
    edits: [
      {
        file: '../src/nodeOps.ts',
        find: '    if (entries.has(name)) {\n      throw new Error(`[metakit] ${table}:',
        replace:
          '    if (false && entries.has(name)) {\n      throw new Error(`[metakit] ${table}:',
      },
    ],
    tests,
  },
  {
    name: 'a list of operation pairs names each by id alone',
    edits: [
      {
        file: '../src/nodeOps.ts',
        find: '    const name = foreignName(op.descriptor)\n',
        replace: '    const name = op.descriptor.id\n',
      },
    ],
    tests,
  },
  {
    name: 'a relation table takes a relation listed twice',
    edits: [
      {
        file: '../src/sqlRender.ts',
        find: '    if (entries.has(relation.name)) {',
        replace: '    if (false && entries.has(relation.name)) {',
      },
    ],
    tests,
  },
  {
    name: 'SQL text ignores its foreign table',
    edits: [
      {
        file: '../src/sql.ts',
        find: "    : Node.foreignTable(options.foreign, 'foreign')",
        replace: '    : new Map()',
      },
    ],
    tests,
  },
  {
    name: 'Drizzle SQL ignores its foreign table',
    edits: [
      {
        file: '../src/drizzle.ts',
        find: "    : Node.foreignTable(options.foreign, 'foreign')",
        replace: '    : new Map()',
      },
    ],
    tests,
  },
  {
    name: 'an evidence key takes a required operation no identity names',
    edits: [
      {
        file: '../src/artifactCanonical.ts',
        find: 'if (identity === undefined || Option.isNone(identity))',
        replace: 'if (identity !== undefined && Option.isNone(identity))',
      },
    ],
    tests,
  },
]
