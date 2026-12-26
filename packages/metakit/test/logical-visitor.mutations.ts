const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/' + file + '.ts', find, replace }],
  tests: ['packages/metakit/test/logical-visitor.test.ts'],
})
export default [
  edit(
    'erase a printed table index after logical conversion',
    'logicalWalk',
    'termRebuild(value, next)',
    'next',
  ),
  edit(
    'lowered logical terminals forget the path snapshot',
    'loweredLogical',
    'shape: reads?.shape',
    'shape: undefined',
  ),
  edit(
    'return a lowered refusal as a successful value',
    'loweredLogical',
    'if (isRefusal(result)) throw result',
    'if (isRefusal(result)) return result',
  ),
  edit(
    'lowered path refuses nonfinite values before the operator',
    'loweredLogical',
    'allowNonFinite: true',
    'allowNonFinite: false',
  ),
]
