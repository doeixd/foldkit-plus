const tests = ['packages/metakit/test/t7-total-claim.test.ts']

export default [
  {
    name: 'checkOperation skips total claim check',
    edits: [
      {
        file: '../src/operationChecks.ts',
        find: '  if (claims.total === true) {',
        replace: '  if (false && claims.total === true) {',
      },
    ],
    tests,
  },
  {
    name: 'checkOperation allows null return for non-null strict arguments under total',
    edits: [
      {
        file: '../src/operationChecks.ts',
        find: "      if (desc.nulls === 'strict' && !args.includes(null) && res === null) {",
        replace: '      if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'checkOperation omits total from rewrite evidence',
    edits: [
      {
        file: '../src/operationChecks.ts',
        find: "        claimName === 'idempotent' ||\n        claimName === 'total'",
        replace: "        claimName === 'idempotent'",
      },
    ],
    tests,
  },
  {
    name: 'lawObligations omits total claim',
    edits: [
      {
        file: '../src/operationChecks.ts',
        find: "  if (claims.total === true) names.push('total')",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'Operation.describe omits total claim',
    edits: [
      {
        file: '../src/operation.ts',
        find: '      ...(claims.total === true ? { total: true } : {}),',
        replace: '',
      },
    ],
    tests,
  },
]
