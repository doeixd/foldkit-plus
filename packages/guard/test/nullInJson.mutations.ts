/** A JSON column's physical type cannot tell the judge whether a record is complete. */
export default [
  {
    name: 'an object at a list field leaves the guard undecided',
    edits: [
      {
        file: '../../metakit/src/ops/heldWhole.ts',
        find: '    return partsWhole(value, ast, open, reads)',
        replace:
          '    return !members.some(SchemaAST.isArrays) && partsWhole(value, ast, open, reads)',
      },
    ],
    tests: ['packages/guard/test/nullInJson.test.ts'],
  },
]
