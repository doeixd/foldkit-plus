const tests = [
  'packages/metakit/test/admission-roots.test.ts',
  'packages/metakit/test/admission-lowered.test.ts',
]
const split = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/' + file, find, replace }],
  tests,
})

export default [
  split(
    'only permanently immutable objects can be shared between roots',
    'stateCopy.ts',
    'const prior = shared?.get(value)',
    'const held = shared?.get(value); const prior = held && made.has(held) ? held : undefined',
  ),
  split(
    'a page starts a fresh snapshot at each checked root',
    'compileLower.ts',
    "const snapshotArgs = [J.value(undefined), J.name('admission')]",
    'const snapshotArgs = []',
  ),
  split(
    'the lowered copy loses the shared snapshot',
    'loweredCopy.ts',
    'earlier === undefined ? aliases(state, admission) : undefined',
    'earlier === undefined ? aliases(state) : undefined',
  ),
  split(
    'the state starts a new snapshot after input and supplied values',
    'transitionStep.ts',
    'admitting(transition.keeps.written.value.copy, state, frame)',
    'admitting(transition.keeps.written.value.copy, state)',
  ),
  split(
    'a later root reads the caller again',
    'stateCopy.ts',
    'const copy = visit(prior ?? value)',
    'const copy = visit(value)',
  ),
  split(
    'a kept check trusts a frame supplied from JavaScript',
    'copyWalk.ts',
    'isObject(frame) && #admission in frame',
    'isObject(frame)',
  ),
]
