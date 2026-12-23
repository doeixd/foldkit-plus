/**
 * Mutations proving the boundary of a set's order can fail: a printed step
 * that leaves `sets` out where a value may hold one, or carries the order
 * where none can; a reader that answers of a set it was handed no way to read.
 *
 * Run: `pnpm mutate packages/metakit/test/set-boundary.mutations.ts`
 */
const tests = ['packages/metakit/test/set-boundary.test.ts']

const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})

export default [
  edit(
    'a printed step never names `sets`',
    'compileSets.ts',
    "  may ? [use(scope.unit, 'sets')] : []",
    '  []',
  ),
  edit(
    'a printed step always names `sets`',
    'compileSets.ts',
    "  may ? [use(scope.unit, 'sets')] : []",
    "  [use(scope.unit, 'sets')]",
  ),
  edit(
    'an expression is taken for checked',
    'compileSets.ts',
    '  if (!scope.checked) return []\n',
    '',
  ),
  edit(
    'an equality asks only whether an operand is a set, not whether it holds one',
    'compileSets.ts',
    'mayContainSet(checkedPlaces(scope, path))',
    'mayBeSet(checkedPlaces(scope, path))',
  ),
  edit(
    'a read asks what its value holds',
    'compileSets.ts',
    'mayBeSet(checkedPlaces(scope, path))',
    'mayContainSet(checkedPlaces(scope, path))',
  ),
  edit(
    'a struct is taken to hold only what it declares',
    'passes/heldAsts.ts',
    '    if (SchemaAST.isObjects(ast)) return inside\n',
    '    if (SchemaAST.isObjects(ast)) return false\n',
  ),
  edit(
    'a read of a struct is handed `sets`',
    'passes/heldAsts.ts',
    '    if (SchemaAST.isObjects(ast)) return inside\n',
    '    if (SchemaAST.isObjects(ast)) return true\n',
  ),
  edit(
    'a kind of Schema nobody looked into admits no set',
    'passes/heldAsts.ts',
    '    return true\n  })\n\n/** Whether a value at `asts` may itself',
    '    return false\n  })\n\n/** Whether a value at `asts` may itself',
  ),
  edit(
    'a place with no Schema admits no set',
    'passes/heldAsts.ts',
    '  asts.length === 0 ||\n  asts.some(ast => {\n    if (seen.has(ast)) return false',
    '  asts.some(ast => {\n    if (seen.has(ast)) return false',
  ),
  edit(
    'a reader handed no `sets` takes a set for a value with no list',
    'loweredBase.ts',
    "  if (sets === undefined) throw new Refusal('unsupported', 'path', UNDECLARED_SET)\n  return sets.list(set)",
    '  return sets === undefined ? [] : sets.list(set)',
  ),
  edit(
    'the screen passes a set nobody can read',
    'loweredScreen.ts',
    "  if (isSet && within.sets === undefined) return new Refusal('unsupported', at, UNDECLARED_SET)\n",
    '',
  ),
  edit(
    'an equality does not hand `sets` on into a list',
    'loweredBase.ts',
    '!same(a[index], b[index], sets)',
    '!same(a[index], b[index])',
  ),
  edit(
    'a literal that holds a set is printed as an empty record',
    'compileHeld.ts',
    "      onRefuse(\n        fault === 'formless'",
    "      fault === 'set' ? {} : onRefuse(\n        fault === 'formless'",
  ),
]
