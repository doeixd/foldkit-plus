const tests = ['packages/entity/test/forged-operand.test.ts']

export default [
  {
    name: 'operand: data that claims to be an expression is taken as a constant',
    edits: [
      {
        file: '../src/expr/operand.ts',
        find: '  refuseClaim(value)\n',
        replace: '',
      },
    ],
    tests,
  },
]
