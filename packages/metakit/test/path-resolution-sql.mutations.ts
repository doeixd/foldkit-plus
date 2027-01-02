const change = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/sqlLowering.ts', find, replace }],
  tests: ['packages/metakit/test/path-resolution-sql.test.ts'],
})

export default [
  change(
    'a numeric record key becomes a list position',
    'return members.some(SchemaAST.isArrays) ? Option.none() : Option.some(false)',
    'return members.some(SchemaAST.isArrays) ? Option.none() : Option.some(true)',
  ),
  change(
    'a list position becomes a flattened field',
    'if (members.every(SchemaAST.isArrays)) return Option.some(true)',
    'if (members.every(SchemaAST.isArrays)) return Option.some(false)',
  ),
  change(
    'SQL cannot classify the numeric child of a record entry',
    "if (parent.kind !== 'described') return Option.none()",
    "if (parent.kind !== 'described' || !parent.explicit) return Option.none()",
  ),
]
