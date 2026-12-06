const tests = ['packages/metakit/test/null-strict.test.ts']

export default [
  {
    name: 'holdsNoNulText accepts every array without checking element schemas',
    edits: [
      {
        file: '../src/ops/kind.ts',
        find: `(SchemaAST.isArrays(member) &&
          member.elements.every(element => holdsNoNulText(element, seen)) &&
          member.rest.every(element => holdsNoNulText(element, seen))) ||`,
        replace: 'SchemaAST.isArrays(member) ||',
      },
    ],
    tests,
  },
]
