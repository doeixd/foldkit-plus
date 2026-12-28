const tests = ['packages/metakit/test/step-admission-alias.test.ts']
const split = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/' + file, find, replace }],
  tests,
})

export default [
  split(
    'the guard receives separate state lists',
    'stepCheck.ts',
    'state, aliases(state, admission)',
    'state',
  ),
  split(
    'input and supplied checks unfold aliases',
    'wholeCheck.ts',
    'state, aliases(state, admissionOf(frame))',
    'state',
  ),
  split(
    'the lowered step unfolds aliases',
    'loweredCopy.ts',
    'earlier === undefined ? aliases(state, admission) : undefined',
    'undefined',
  ),
  split(
    'the second guide inherits the first class declaration',
    'stateCopy.ts',
    'const checked = visit(snapshot)',
    'const checked = snapshot',
  ),
  split(
    'the second guide enumerates the caller again',
    'stateCopy.ts',
    'const checked = visit(snapshot)',
    'const checked = visit(value)',
  ),
]
