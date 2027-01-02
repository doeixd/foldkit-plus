const mutation = (name: string, find: string, replace: string, file = 'mutantOutcome') => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests: ['packages/metakit/test/mutant-outcome.test.ts'],
})

export default [
  mutation(
    'the comparison rejects a readable NaN',
    '() => undefined, hasNoOneList',
    '(at, value) => Number.isNaN(value) ? unordered(at) : undefined, hasNoOneList',
    'nodeText',
  ),
  mutation(
    'screen the caller again instead of its observed fields',
    'const copy = comparisonOf(value, traversal)',
    'const copy = value',
    'readBySchema',
  ),
  mutation(
    'omit declared symbols when comparing states',
    'const value = comparingFields(shape, () => readWhole(ast, stored, shape))',
    'const value = readWhole(ast, stored, shape)',
    'readBySchema',
  ),
  mutation(
    'compare raw states without reading the declared fields',
    'return isRefusal(b) ? b : sameLogicalValues(a, b)',
    'return isRefusal(b) ? b : sameLogicalValues(left, right)',
    'readBySchema',
  ),
  mutation(
    'the report compares raw states as answers',
    'sameToReaders(stateAst, left.success.state, right.success.state)',
    'sameAnswer(left.success.state, right.success.state)',
  ),
  mutation(
    'declare every two refused reads equivalent',
    'if (isRefusal(a)) return a',
    'if (isRefusal(a)) return true',
    'readBySchema',
  ),
  mutation(
    'a NUL in a sibling makes the sign of zero distinguishable',
    '() => undefined, hasNoOneList',
    'equalityScalar, hasNoOneList',
    'nodeText',
  ),
  mutation(
    'a value outside equality can never agree',
    'return isRefusal(answer) ? sameStored(left, right) : answer',
    'return answer === true',
  ),
]
