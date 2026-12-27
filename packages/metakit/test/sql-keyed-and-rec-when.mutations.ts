/**
 * Mutations for `Rec` schema preservation across `Expr.when` and `Opt.getOrElse`
 * (`ops/recSchema.ts`, `ops/rec.ts`): every semantic branch must be killed by
 * `sql-keyed-and-rec-when.test.ts`.
 */
const tests = ['packages/metakit/test/sql-keyed-and-rec-when.test.ts']

export default [
  // The patch row 270 J1 replaced: the Schema written onto the shared node, read before the
  // expression's own carriers. The shared-node test must fail on it.
  {
    name: 'recSchema: restore the record Schema written onto the node (28f84197c, 3c4ecf369)',
    edits: [
      {
        file: '../src/ops/recSchema.ts',
        find: `export const withRecordSchema = <Env, A>(expr: Expr<Env, A>, struct: StructSchema): Expr<Env, A> =>
  wrapOver(expr.node, [expr], struct)`,
        replace: `export const withRecordSchema = <Env, A>(expr: Expr<Env, A>, struct: StructSchema): Expr<Env, A> => {
  Object.defineProperty(expr.node, Symbol.for('metakit/Rec.schema'), { value: struct, configurable: true })
  return wrapOver(expr.node, [expr], struct)
}`,
      },
      {
        file: '../src/ops/recSchema.ts',
        find: '  const known = knownIn(record)(record.node)\n',
        replace:
          "  const known = Reflect.get(record.node, Symbol.for('metakit/Rec.schema'))?.ast ?? knownIn(record)(record.node)\n",
      },
    ],
    tests,
  },
  {
    name: 'recSchema: a node known by two differing Schemas takes the last',
    edits: [
      {
        file: '../src/ops/termAst.ts',
        find: '      if (Option.isNone(joined)) return undefined\n      found = joined.value\n',
        replace: '      found = ast\n',
      },
    ],
    tests,
  },
  {
    name: 'opt: Opt.getOrElse passes on no carrier',
    edits: [
      {
        file: '../src/ops/opt.ts',
        find: '[\n      value,\n      fallback,\n    ]),',
        replace: '[]),',
      },
    ],
    tests,
  },
  {
    name: 'exprTerms: Expr.when passes on no carrier',
    edits: [
      {
        file: '../src/exprTerms.ts',
        find: '[\n    cond,\n    branches.then,\n    branches.else,\n  ])',
        replace: '[])',
      },
    ],
    tests,
  },
  {
    name: 'opt: Opt.map passes on no carrier from its body',
    edits: [
      { file: '../src/ops/opt.ts', find: '      [present, body],', replace: '      [present],' },
    ],
    tests,
  },
  {
    name: 'opt: Opt.match passes on no carrier from its arms',
    edits: [
      {
        file: '../src/ops/opt.ts',
        find: '[\n      present,\n      onSome,\n      onNone,\n    ])',
        replace: '[present])',
      },
    ],
    tests,
  },
  {
    name: 'arr: a fold passes on no carrier from its bodies (Arr.find)',
    edits: [
      {
        file: '../src/ops/arr.ts',
        find: '      [list, ...Option.toArray(test), ...Option.toArray(value)],',
        replace: '      [list],',
      },
    ],
    tests,
  },
  {
    name: 'recSchema: drop structAstOf unification in unifyAst',
    edits: [
      {
        file: '../src/ops/termAst.ts',
        find: `const unifyAst = (left: SchemaAST.AST, right: SchemaAST.AST): Option.Option<SchemaAST.AST> => {
  if (left === right) return Option.some(left)
  const leftStruct = structAstOf(left)
  const rightStruct = structAstOf(right)
  return Option.isSome(leftStruct) && Option.isSome(rightStruct)
    ? joinStructAst(leftStruct.value, rightStruct.value)
    : Option.some(unionAst(left, right))
}`,
        replace:
          'const unifyAst = (left: SchemaAST.AST, right: SchemaAST.AST): Option.Option<SchemaAST.AST> =>\n  left === right ? Option.some(left) : Option.none()',
      },
    ],
    tests,
  },
  {
    name: 'recSchema: join any two structs of equal length, whatever their fields',
    edits: [
      {
        file: '../src/ops/termAst.ts',
        find: "    if (typeof prop.name !== 'string' || other.name !== prop.name) return Option.none()\n    if (prop.type === other.type) {",
        replace: "    if (typeof prop.name !== 'string') return Option.none()\n    if (true) {",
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
