const tests = ['packages/metakit/test/operation-sql-soundness.test.ts']
const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit(
    'H1a: nodeFitsForeignArg skips arr.at handling and falls through to operandKind',
    '../src/passes/shapeKind.ts',
    `        if (op.id === 'arr.at') {
          const list = args[0]!
          const index = args[1]!
          if (Node.$is('Lit')(list) && Array.isArray(list.value)) {
            const values: ReadonlyArray<unknown> = list.value
            const pos = literalPosition(index)
            return pos === undefined
              ? values.every(literalValueFits)
              : pos < 0 || pos >= values.length || literalValueFits(values[pos])
          }
          return Option.match(elementAstsAt(list, index), {
            onNone: () => false,
            onSome: asts => asts.every(el => astFitsTarget(el, target.ast, check.is)),
          })
        }`,
    ``,
  ),
  edit(
    'H1b: nodeFitsForeignArg skips literal array check in arr.at',
    '../src/passes/shapeKind.ts',
    `          if (Node.$is('Lit')(list) && Array.isArray(list.value)) {
            const values: ReadonlyArray<unknown> = list.value
            const pos = literalPosition(index)
            return pos === undefined
              ? values.every(literalValueFits)
              : pos < 0 || pos >= values.length || literalValueFits(values[pos])
          }`,
    ``,
  ),
  edit(
    'M1: reduceInputWithin drops result-to-accumulator astFitsTarget check',
    '../src/passes/shapeKind.ts',
    `  if (
    op.result === undefined ||
    !astFitsTarget(op.result.ast, op.args[0]!.ast, op.checkArgs[0]!.is)
  ) {
    return false
  }`,
    ``,
  ),
  edit(
    'L1a: parenthesized omits newline before closing paren on trailing -- comment',
    '../src/operationSql.ts',
    `      combine(['(', inner, containsLineComment(fragment) ? '\\n)' : ')']),`,
    `      combine(['(', inner, ')']),`,
  ),
  edit(
    'L1b: containsLineComment skips nested SqlPiece holes',
    '../src/operationSql.ts',
    `const containsLineComment = (fragment: SqlPiece): boolean =>
  fragment.strings.some(text => text.includes('--')) ||
  fragment.holes.some(hole => isSqlPiece(hole) && containsLineComment(hole))`,
    `const containsLineComment = (fragment: SqlPiece): boolean =>
  fragment.strings.some(text => text.includes('--'))`,
  ),
]
