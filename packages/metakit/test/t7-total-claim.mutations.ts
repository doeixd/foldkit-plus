const tests = ['packages/metakit/test/t7-total-claim.test.ts']
const equations = '../src/ops/lawEquations.ts'

export default [
  {
    name: 'checkOperation skips total claim check',
    edits: [
      {
        file: equations,
        find: '  if (total === true) {',
        replace: '  if (false && total === true) {',
      },
    ],
    tests,
  },
  {
    name: 'checkOperation allows null return for non-null strict arguments under total',
    edits: [
      {
        file: equations,
        find: 'return actual !== null\n',
        replace: 'return true\n',
      },
    ],
    tests,
  },
  {
    name: 'checkOperation omits total from rewrite evidence',
    edits: [
      {
        file: equations,
        find: '          held.push({ claim, counted })',
        replace: "          if (claim !== 'total') held.push({ claim, counted })",
      },
    ],
    tests,
  },
  {
    name: 'lawObligations omits total claim',
    edits: [
      {
        file: '../src/operationChecksObligations.ts',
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
        file: '../src/operationSchema.ts',
        find: '      ...(claims.total === true ? { total: true } : {}),',
        replace: '',
      },
    ],
    tests,
  },
]
