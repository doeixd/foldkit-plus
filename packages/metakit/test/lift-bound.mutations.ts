const tests = ['packages/metakit/test/lift-bound.test.ts']
const change = (name: string, find: string, replace: string, file = '../src/nodePaths.ts') => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})
export default [
  change(
    'lift treats a row as the root environment',
    'const bound = place?.bound',
    'const bound = undefined',
  ),
  change('lift takes a zero-length read from the inner schema', 'keepOuter(place, path)', 'false'),
  change(
    'lift hides a bound opaque read',
    'if (bound !== undefined)\n        throw new Error',
    'if (false)\n        throw new Error',
  ),
  change(
    'lift guesses no reads for an unbounded callback',
    'Option.map(reads, list => list.map(s => [...segments, ...s]))',
    'Option.some([])',
  ),
  change(
    'lift trusts a forged place',
    'prefixAt(nodeOf(expr), pathNode(path))',
    'prefixAt(nodeOf(expr), path.node)',
    '../src/exprTerms.ts',
  ),
]
