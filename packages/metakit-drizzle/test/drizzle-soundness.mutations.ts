const tests = ['packages/metakit-drizzle/test/drizzle-soundness.test.ts']

export default [
  {
    name: 'H1: toUpdate initializes set as plain {} instead of Object.create(null)',
    edits: [
      {
        file: '../src/index.ts',
        find: 'const set: Record<string, SQL> = Object.create(null)',
        replace: 'const set: Record<string, SQL> = {}',
      },
    ],
    tests,
  },
  {
    name: 'M1: toWhere skips the symbol guard on what it reads of options.env',
    edits: [
      {
        file: '../../metakit/src/sqlParameters.ts',
        find: "    if (typeof from === 'symbol') return Option.none()",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'M2: renderRows skips the check of an empty foreignKey',
    edits: [
      {
        file: '../../metakit/src/sqlRenderer.ts',
        find: 'if (foreignKeys.length === 0) {',
        replace: 'if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'M3: an alias is taken as the related table',
    edits: [
      {
        file: '../src/index.ts',
        find: '    isTableAlias(table)\n      ? Result.fail(',
        replace: '    false\n      ? Result.fail(',
      },
    ],
    tests,
  },
  {
    name: 'L1: the renderer skips the dialect’s limit of parameters',
    edits: [
      {
        file: '../../metakit/src/sqlRenderer.ts',
        find: 'if (++params > limit) {',
        replace: 'if (false) {',
      },
    ],
    tests,
  },
]
