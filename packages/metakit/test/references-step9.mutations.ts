export default [
  {
    name: 'a relation key is taken whether or not it is a column of its table',
    edits: [
      {
        file: '../src/drizzle.ts',
        find: '  Object.values(columns).includes(column)\n',
        replace: '  true || Object.values(columns).includes(column)\n',
      },
    ],
    tests: ['packages/metakit/test/sql-parity-rows.test.ts'],
  },
  {
    name: 'an allowlist of operations names them by id alone',
    edits: [
      {
        file: '../src/nodeOps.ts',
        find: '=> new Set(ops.map(foreignName))',
        replace: '=> new Set(ops.map(op => op.id))',
      },
    ],
    tests: ['packages/metakit/test/k12-allowlist-and-op-id.test.ts'],
  },
  {
    name: 'checkOpSoundness checks one fixed operator whatever it is given',
    edits: [
      {
        file: '../src/conformance.ts',
        find: '    const call = Node.Call({ op, args })',
        replace: '    const call = Node.Call({ op: coreOps[id], args })',
      },
    ],
    tests: ['packages/metakit/test/conformance.test.ts'],
  },
  {
    name: 'the row prefix of a lowering is ignored',
    edits: [
      {
        file: '../src/sqlLowering.ts',
        find: '        const rowPrefix = options.rowPrefix.segments\n',
        replace: '        const rowPrefix: ReadonlyArray<string> = []\n',
      },
    ],
    tests: ['packages/metakit/test/textOps.test.ts'],
  },
  {
    name: 'dependent readiness ignores the row prefix it is given',
    edits: [
      {
        file: '../src/graph/readiness.ts',
        find: '!Path.isPrefix(rowPrefix.segments, segs)',
        replace: '!Path.isPrefix([], segs)',
      },
    ],
    tests: ['packages/metakit/test/graph.test.ts'],
  },
  {
    name: 'a Model address keeps only the first segment of its path',
    edits: [
      {
        file: '../src/graph/structure.ts',
        find: 'modelAddress(path.segments)',
        replace: 'modelAddress(path.segments.slice(0, 1))',
      },
    ],
    tests: ['packages/metakit/test/graph.test.ts', 'packages/metakit/test/graph-overlaps.test.ts'],
  },
  {
    name: 'a row address drops the field path',
    edits: [
      {
        file: '../src/graph/structure.ts',
        find: '  entity,\n  segments: path.segments,',
        replace: '  entity,\n  segments: [],',
      },
    ],
    tests: ['packages/metakit/test/graph.test.ts', 'packages/metakit/test/graph-overlaps.test.ts'],
  },
  {
    name: 'a definition forgets the entries it builds on',
    edits: [
      {
        file: '../src/toolingDefinitions.ts',
        find: '(options?.dependsOn ?? []).map(({ id }) => id)',
        replace: '[]',
      },
    ],
    tests: ['packages/metakit/test/tooling.test.ts'],
  },
  {
    name: 'a definition names the entries it builds on by their origin',
    edits: [
      {
        file: '../src/toolingDefinitions.ts',
        find: '(options?.dependsOn ?? []).map(({ id }) => id)',
        replace: "(options?.dependsOn ?? []).map(() => 'Account.available')",
      },
    ],
    tests: ['packages/metakit/test/tooling.test.ts'],
  },
]
