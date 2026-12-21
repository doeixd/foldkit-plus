/** Row 251 part 2 (#770): each reader runs the check an identity names; each mutation runs the author's function somewhere. */
const tests = ['packages/metakit/test/check-identity.test.ts']

const one = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})

export default [
  one(
    "an identified filter keeps the author's function",
    'schemaRebuild.ts',
    '      return identity === undefined ? filter : revive(identity, filter.annotations)\n',
    '      return filter\n',
  ),
  one(
    "a group's checks keep the author's functions",
    'schemaRebuild.ts',
    'checks.every((each, at) => each === group.checks[at])',
    'true',
  ),
  one(
    'a check no reviver holds runs as it is',
    'schemaRebuild.ts',
    '  if (reviver === undefined) {\n    throw',
    '  if (reviver === undefined) {\n    return Schema.makeFilter(() => undefined)\n    throw',
  ),
  one(
    'a payload the reviver refuses is taken',
    'schemaRebuild.ts',
    '  if (Result.isFailure(payload)) {\n',
    '  if (false) {\n',
  ),
  one(
    "a text id's check is rebuilt as one that refuses nothing",
    'schemaRebuild.ts',
    '    if (minLength === undefined) return',
    '    if (true) return',
  ),
  one(
    "the Input check runs the author's Schema",
    'transitionAssemble.ts',
    '  const liveInput = Option.map(parts.inputSchema, schema => checkerOf(rebuilt(schema)))\n',
    '  const liveInput = Option.map(parts.inputSchema, checkerOf)\n',
  ),
  one(
    "the Supplied check runs the author's Schema",
    'transitionAssemble.ts',
    '  const liveSupplied = Option.map(parts.suppliedSchema, schema => checkerOf(rebuilt(schema)))\n',
    '  const liveSupplied = Option.map(parts.suppliedSchema, checkerOf)\n',
  ),
  one(
    "the Written check runs the author's Schema",
    'transitionAssemble.ts',
    '  ].map(({ schema, at }) => ({ schema: rebuilt(schema), at }))\n',
    '  ]\n',
  ),
  one(
    "the whole check walks a keyed row as its list's annotation keeps it",
    'wholeCheck.ts',
    '      const walked = rowAst === undefined ? invalid([]) : walk(rowAst, row, atLeaf)\n',
    '      const walked = walk(keyed.value.list.rest[0]!, row, atLeaf)\n',
  ),
  one(
    "a step's row check walks a keyed row as its list's annotation keeps it",
    'stepCheck.ts',
    'Result.isSuccess(walk(plan.row, row))',
    'Result.isSuccess(walk(keyedListOf(node).pipe(Option.getOrThrow).list.rest[0]!, row))',
  ),
  one(
    "checkOf tests the author's Schema",
    'checkOf.ts',
    'read(rebuiltType(schema.ast))',
    'read(SchemaAST.toType(schema.ast))',
  ),
  one(
    "a machine's entry check runs the author's Schema",
    'machineStart.ts',
    '  const type = rebuiltType(schema.ast)\n',
    '  const type = Schema.toType(schema).ast\n',
  ),
]
