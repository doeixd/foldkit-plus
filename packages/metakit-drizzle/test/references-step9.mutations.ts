export default [
  {
    name: 'a relation key is taken whether or not it is a column of its table',
    edits: [
      {
        file: '../src/index.ts',
        find: 'Result.fail(`"${column.name}" is not a column of its table`)',
        replace: 'Result.succeed(found(column.name, column))',
      },
    ],
    tests: ['packages/metakit-drizzle/test/sql-parity-rows.test.ts'],
  },
  {
    name: 'an allowlist of operations names them by id alone',
    edits: [
      {
        file: '../../metakit/src/foreignNames.ts',
        find: 'reflectApply(setAdd, names, [foreignName(ops[at]!)])',
        replace: 'reflectApply(setAdd, names, [ops[at]!.id])',
      },
    ],
    tests: ['packages/metakit/test/k12-allowlist-and-op-id.test.ts'],
  },
  {
    name: 'checkOpSoundness checks one fixed operator whatever it is given',
    edits: [
      {
        file: '../../metakit/src/conformance.ts',
        find: 'const all = cases(op)',
        replace: 'const all = cases(coreOps[id])',
      },
    ],
    tests: ['packages/metakit/test/conformance.test.ts'],
  },
  {
    name: 'the row prefix of a lowering is ignored',
    edits: [
      {
        file: '../../metakit/src/sqlLowering.ts',
        find: '        const rowPrefix = Path.segmentsOf(options.rowPrefix)\n',
        replace: '        const rowPrefix: ReadonlyArray<string> = []\n',
      },
    ],
    tests: ['packages/metakit/test/textOps.test.ts'],
  },
  {
    name: 'dependent readiness ignores the row prefix it is given',
    edits: [
      {
        file: '../../metakit/src/graph/readiness.ts',
        find: '!isLiteralPrefix(prefix, segs)',
        replace: '!isLiteralPrefix([], segs)',
      },
    ],
    tests: ['packages/metakit/test/graph.test.ts'],
  },
  {
    name: 'a Model address keeps only the first segment of its path',
    edits: [
      {
        file: '../../metakit/src/graph/structure.ts',
        find: 'modelAddress(Path.segmentsOf(path))',
        replace: 'modelAddress(Path.segmentsOf(path).slice(0, 1))',
      },
    ],
    tests: ['packages/metakit/test/graph.test.ts', 'packages/metakit/test/graph-overlaps.test.ts'],
  },
  {
    name: 'a row address drops the field path',
    edits: [
      {
        file: '../../metakit/src/graph/structure.ts',
        find: '  entity,\n  segments: Path.segmentsOf(path),',
        replace: '  entity,\n  segments: [],',
      },
    ],
    tests: ['packages/metakit/test/graph.test.ts', 'packages/metakit/test/graph-overlaps.test.ts'],
  },
  {
    name: 'a definition forgets the entries it builds on',
    edits: [
      {
        file: '../../metakit/src/toolingRelations.ts',
        find: '      const direct = uniqueSorted(edges.filter(e => e.resolved).map(e => e.to))',
        replace: '      const direct: ReadonlyArray<DeclarationId> = []',
      },
    ],
    tests: ['packages/metakit/test/tooling.test.ts'],
  },
  {
    name: 'a definition names the entries it builds on by their origin',
    edits: [
      {
        file: '../../metakit/src/toolingRelations.ts',
        find: '      const direct = uniqueSorted(edges.filter(e => e.resolved).map(e => e.to))',
        replace:
          "      const direct = uniqueSorted(edges.filter(e => e.resolved).map(() => 'Account.available'))",
      },
    ],
    tests: ['packages/metakit/test/tooling.test.ts'],
  },
]
