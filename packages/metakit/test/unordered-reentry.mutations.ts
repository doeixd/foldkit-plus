const tests = ['packages/metakit/test/unordered-reentry.test.ts']
const edit = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/copyWalk.ts', find, replace }],
  tests,
})

export default [
  edit('reuse marked positions for a stored array', 'return stored ?? value', 'return value'),
  edit(
    'reuse a marked whole in a later fold',
    'noteUnordered(out)\n    same = false',
    'noteUnordered(out)',
  ),
]
