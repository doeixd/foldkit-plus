const tests = ['packages/metakit/test/references-row56.test.ts']

export default [
  {
    name: 'a list of operation pairs takes an operation listed twice',
    edits: [
      {
        file: '../src/foreignNames.ts',
        find: '    if (reflectApply(mapHas, entries, [name])) {\n      throw new Error(`[metakit] ${table}:',
        replace:
          '    if (false && reflectApply(mapHas, entries, [name])) {\n      throw new Error(`[metakit] ${table}:',
      },
    ],
    tests,
  },
  {
    name: 'a list of operation pairs names each by id alone',
    edits: [
      {
        file: '../src/foreignNames.ts',
        find: '    const name = foreignName(pair[0].descriptor)\n',
        replace: '    const name = pair[0].descriptor.id\n',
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
    name: 'foreign lowerings find a lowering by id alone',
    edits: [
      {
        file: '../src/operationSql.ts',
        find: '      const entry = found?.[dialect]\n',
        replace:
          '      const entry = [...entries.values()].find(each => each.key.startsWith(`${op.id}@`))?.[dialect]\n',
      },
    ],
    tests,
  },
  {
    name: 'SQL text ignores its foreign lowerings',
    edits: [
      {
        file: '../src/sqlRenderer.ts',
        find: '  const foreign = options.foreign ?? lowerings()',
        replace: '  const foreign = lowerings()',
      },
    ],
    tests,
  },
  {
    name: 'an evidence key takes a required operation no identity names',
    edits: [
      {
        file: '../src/artifactEvidence.ts',
        find: 'if (identity === undefined || Option.isNone(identity))',
        replace: 'if (identity !== undefined && Option.isNone(identity))',
      },
    ],
    tests,
  },
]
