// The Schema of a term's result, stated per operation: what it holds, whether it is still the set it was made from, whether it may give nothing.
const tests = ['packages/metakit/test/term-result-schema.test.ts']
const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests,
})

export default [
  mutation(
    'a last map stores what a computed term gives as its operand holds it',
    'ops/beside',
    'isExpr(input) ? heldAstOf(input) : Option.none()',
    'isExpr(input) ? astOf(input) : Option.none()',
  ),
  mutation(
    'a find holds the place its value is read from',
    'ops/termAst',
    'if (heldOnly) return Option.none()',
    '',
  ),
  mutation(
    'an operation holds the place of its operand',
    'ops/termAst',
    "if (heldOnly && op.id !== 'null.coalesce') return Option.none()",
    '',
  ),
  mutation(
    'a list made from a set is that set',
    'ops/termAst',
    'onNone: () => ast,\n      onSome: each => new SchemaAST.Arrays(false, [], [each]),',
    'onNone: () => ast,\n      onSome: () => ast,',
  ),
  mutation(
    'two sides that may both give nothing are refused',
    'ops/compared',
    '!nodes.every(mayGiveNull({ place: path => placeOfAst(path.ast) }))',
    'true',
  ),
  mutation(
    'one side that may give nothing lifts the refusal',
    'ops/compared',
    'nodes.every(mayGiveNull(',
    'nodes.some(mayGiveNull(',
  ),
  mutation(
    'a boolean of a literal Option holds it',
    'compileOptionFields',
    "(Node.isForeign(op) || op.returns === 'operand') && args.some(givesOptionLiteral)",
    'args.some(givesOptionLiteral)',
  ),
]
