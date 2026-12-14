/** Row 252 (#769): each mutation reports a struct's failing field in declaration order on one side. */
const tests = ['packages/metakit/test/failure-place.test.ts']

const one = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})

export default [
  one(
    "the oracle takes a node's first issue",
    'wholeCheckPath.ts',
    '        issue = leastOf(issue.issues)\n',
    '        issue = issue.issues[0]\n',
  ),
  one(
    'the oracle reports the issue of the parse that stops at the first',
    'wholeCheck.ts',
    '  return invalid(storedPathOf(ast, value, reported(ast, value, failed.error)))\n',
    '  return invalid(storedPathOf(ast, value, failed.error))\n',
  ),
  one(
    'positions compare as text',
    'wholeCheckPath.ts',
    "  if (typeof a === 'number' && typeof b === 'number') return a < b\n",
    '',
  ),
  one(
    "the oracle's walk reports the first failing field",
    'wholeCheck.ts',
    '    if (failed !== undefined && !precedes(property.name, failed.name)) continue\n',
    '    if (failed !== undefined) continue\n',
  ),
  one(
    "checkOf lists a struct's fields in declaration order",
    'checkOf.ts',
    'fields: [...ast.propertySignatures].sort(byName).map(',
    'fields: [...ast.propertySignatures].map(',
  ),
  one(
    "a machine's entry names the first issue",
    'machineStart.ts',
    '        before(each.path ?? [], least.path ?? []) ? each : least,\n',
    '        least,\n',
  ),
]
