/**
 * Mutations for `Rec` schema preservation across `Expr.when` and `Opt.getOrElse`
 * (`ops/recSchema.ts`, `ops/rec.ts`): every semantic branch must be killed by
 * `sql-keyed-and-rec-when.test.ts`.
 */
const tests = ['packages/metakit/test/sql-keyed-and-rec-when.test.ts']

export default [
  {
    name: 'recSchema: skip node symbol attachment in withRecordSchema',
    edits: [
      {
        file: '../src/ops/recSchema.ts',
        find: `  if (Object.isExtensible(expr.node)) {
    Object.defineProperty(expr.node, RecordSchemaKey, {
      value: struct,
      enumerable: false,
      configurable: true,
    })
  }`,
        replace: '  // mutated: skip node symbol attachment',
      },
    ],
    tests,
  },
  {
    name: 'recSchema: drop structAstOf unification in unifyAst',
    edits: [
      {
        file: '../src/ops/recSchema.ts',
        find: `const unifyAst = (left: SchemaAST.AST, right: SchemaAST.AST): Option.Option<SchemaAST.AST> => {
  if (left === right) return Option.some(left)
  const leftStruct = structAstOf(left)
  const rightStruct = structAstOf(right)
  if (
    Option.isSome(leftStruct) &&
    Option.isSome(rightStruct) &&
    sameStructAst(leftStruct.value, rightStruct.value)
  ) {
    return leftStruct
  }
  return Option.none()
}`,
        replace:
          'const unifyAst = (left: SchemaAST.AST, right: SchemaAST.AST): Option.Option<SchemaAST.AST> =>\n  left === right ? Option.some(left) : Option.none()',
      },
    ],
    tests,
  },
  {
    name: 'recSchema: treat any two structs of equal length as equal in sameStructAst',
    edits: [
      {
        file: '../src/ops/recSchema.ts',
        find: `    a.propertySignatures.every(
      (prop, index) =>
        b.propertySignatures[index]?.name === prop.name &&
        b.propertySignatures[index]?.type === prop.type,
    )`,
        replace: '    true',
      },
    ],
    tests,
  },
  {
    name: 'rec: drop schemaOf fallback in inspectRecord',
    edits: [
      {
        file: '../src/ops/rec.ts',
        find: '  const struct = carriedSchema(record) ?? Option.getOrUndefined(schemaOf(record))',
        replace: '  const struct = carriedSchema(record)',
      },
    ],
    tests,
  },
]
