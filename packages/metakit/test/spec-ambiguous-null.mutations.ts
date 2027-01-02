const edit = (name: string, find: string, replace: string, file = './spec/held.ts') => ({
  name,
  edits: [{ file, find, replace }],
  tests: ['packages/metakit/test/spec-ambiguous-null.test.ts'],
})

export default [
  edit(
    'choose None for an explicit second absence',
    "return Result.fail('ambiguous absence')",
    'return Result.succeed(Option.some(Option.none()))',
  ),
  edit(
    'count null admitted by an open payload as an explicit second absence',
    'SchemaAST.isNull(ast) || SchemaAST.isUndefined(ast) ||',
    'admits(ast, null) || SchemaAST.isUndefined(ast) ||',
  ),
  edit(
    'forget why a nested member refused placement',
    'refused = Option.some(stored.failure)',
    "refused = Option.some('no absence')",
  ),
  edit(
    'classify ambiguous construction as an invalid write',
    "if (failure === 'ambiguous absence')",
    'if (false)',
    './spec/step.ts',
  ),
  edit(
    'lose the target of an ambiguous write',
    'ambiguous(write.target)',
    "Refused.named('ill-typed', 'write of null')",
    './spec/step.ts',
  ),
  edit(
    'give an ambiguous emit a state write target',
    "Refused.named('ill-typed', 'write of null')",
    'ambiguous([tag])',
    './spec/step.ts',
  ),
]
