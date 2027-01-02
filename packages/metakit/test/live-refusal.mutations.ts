const tests = ['packages/metakit/test/live-refusal.test.ts']
const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests,
})

export default [
  mutation(
    'standalone path projections trust nested caller diagnostics',
    'pathRead',
    'isObject(value) ? shapeOnce(suppliedRefusal) : undefined',
    'isObject(value) ? shapeOnce() : undefined',
  ),
  mutation(
    'a changed prototype hides the origin of a refusal',
    'readOnce',
    'suppliedRefusal(value) === undefined && (isPlainRecord(value) || isPlainArray(value))',
    'isPlainRecord(value) || isPlainArray(value)',
  ),
  mutation(
    'a caller can replay a refusal at the root',
    'pathRead',
    'return observed(Node.rootOf(env))',
    'return Node.rootOf(env)',
  ),
  mutation(
    'a descriptor supplies its own diagnostic',
    'pathRead',
    'unreadable(read) : observed(read.value)',
    'unreadable(read) : read.value',
  ),
  mutation(
    'a selected row supplies its own diagnostic',
    'ops/folds',
    'answers.value(index) : observed(elements[index])',
    'answers.value(index) : elements[index]',
  ),
  mutation(
    'a whole read trusts nested diagnostics',
    'readOnce',
    'const issue = suppliedRefusal(value)',
    'const issue = undefined',
  ),
  mutation(
    'set members escape the storage check',
    'copyWalk',
    'shape: shapeOnce(suppliedRefusal)',
    'shape: shapeOnce()',
  ),
  mutation(
    'a compiled constant opens an unread root',
    'loweredCopy',
    'root: env,',
    'root: walked(env),',
  ),
  mutation(
    'a generated diagnostic is reinterpreted as input',
    'ops/eval',
    '  if (Node.isRefusal(value)) return value\n  const copy = comparisonOf(value, traversal)',
    '  const copy = comparisonOf(value, traversal)',
  ),
]
