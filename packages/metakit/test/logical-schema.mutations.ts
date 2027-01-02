const edit = (
  name: string,
  file: string,
  find: string,
  replace: string,
  test = 'logical-schema',
) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests: [`packages/metakit/test/${test}.test.ts`],
})
const schema = 'logicalSchema'

export default [
  edit(
    'a converted read claims the Schema of a value it changes',
    schema,
    'const answer = alike(ast, declaresFields)',
    'const answer = alike(ast, () => false)',
  ),
  edit(
    'a converted read claims no Schema at all',
    schema,
    '? ast : Option.filter(ast, unchanged)',
    '? ast : Option.none()',
  ),
  {
    ...edit(
      'the Option a read ends on counts as one inside its value',
      schema,
      'walkSchema(endsOf(ast)',
      'walkSchema([ast]',
    ),
    survives:
      'an Option is a part the walk goes into, so a walk from the whole asks the same parts',
  },
  edit(
    'a proof counts a refused bigint as taken',
    schema,
    '    SchemaAST.isNull(ast) ||\n',
    '    SchemaAST.isNull(ast) ||\n    SchemaAST.isBigInt(ast) ||\n',
  ),
  {
    ...edit(
      'an endless Schema is walked for ever',
      'schemaInside',
      "if (at === PARTS) return 'endless'",
      'if (at === PARTS) {\n      at--\n      continue\n    }',
    ),
    endless:
      'the walk stands at its limit and never returns; with the limit only taken out it never returns either, and the run ends for want of memory first',
  },
  edit(
    'an endless Schema counts as one whose every part was asked',
    'schemaInside',
    "return 'endless'",
    "return 'all'",
  ),
  edit(
    'a Schema is walked again at every read',
    schema,
    'if (known !== undefined) return known',
    '',
  ),
  edit(
    'a set Effect declares stops the walk of the record around it',
    'setElement',
    "return heldKindOf(ast) === 'Set' ? Option.fromNullishOr(ast.typeParameters[0]) : Option.none()",
    'return Option.none()',
  ),
  edit(
    'a node holds a Schema its read does not keep',
    'nodeTree',
    "forms.terminal === 'logical' && Option.exists",
    'length < 0 && Option.exists',
  ),
  edit(
    'a list of more positions than the path has is taken',
    'readPlanTaken',
    'if (positions.length !== places) return',
    'if (positions.length < places) return',
    'history-read-plan',
  ),
  edit(
    'a loaded read claims the Schema of a value it converts',
    'readBy',
    'resultOf(path.forms, Option.some(readOf(declared).ast))',
    'Option.some(readOf(declared).ast)',
  ),
  edit(
    'a loaded read is given no Schema',
    'readBy',
    'resultOf(path.forms, Option.some(readOf(declared).ast))',
    'Option.none()',
  ),
  edit(
    'a decoder refuses every converted read that carries a Schema',
    'artifactClaims',
    'Option.isNone(read) || Option.isSome(resultOf(plan, read))',
    "Option.isNone(read) || plan.terminal === 'declared'",
  ),
  edit(
    'a decoder believes a converted read that claims an Option inside',
    'artifactClaims',
    'Option.isNone(read) || Option.isSome(resultOf(plan, read))',
    'true',
    'terminal-read',
  ),
  edit(
    'a placed term keeps the conversion of the place it was put in',
    'readFormsJoin',
    'terminal: inner.terminal',
    "terminal: 'declared'",
    'lift-answers',
  ),
  edit(
    'a page takes an undecided Option for data',
    'logicalWalk',
    "if (plain !== undefined && guide?.at === 'undecided') return unsupported(at, EITHER_OPTION)",
    '',
  ),
  edit(
    'a null test in SQL of a struct asks what the read gives',
    'sqlPresence',
    'const place = placeAstOf(node)',
    'const place = node.ast',
  ),
  edit(
    'a value the conversion refuses fits its Schema',
    schema,
    "read.terminal === 'declared' ? ast : Option.filter(ast, each => alike(each, () => false))",
    'ast',
  ),
  edit(
    'a value the conversion changes fits no Schema',
    schema,
    'Option.filter(ast, each => alike(each, () => false))',
    'Option.filter(ast, unchanged)',
  ),
]
