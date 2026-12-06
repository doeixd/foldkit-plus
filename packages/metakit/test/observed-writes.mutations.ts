const mutation = (name: string, find: string, replace: string, file = 'transitionObserve') => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests: ['packages/metakit/test/observed-writes.test.ts'],
})

export default [
  mutation(
    'a keyed patch reports the whole list',
    'patch: ({ key, set, value }) =>\n      observePatch(path, key, set, prior, next, subtree(), () => valueOf(value)),',
    'patch: subtree,',
  ),
  mutation(
    'a no-op write is reported as a change',
    'if (onWrite !== undefined && !Object.is(nextState, written.success))',
    'if (onWrite !== undefined)',
    'transitionStep',
  ),
  mutation(
    'a membership change is reported as an ordinary path',
    'insert: membership,',
    'insert: subtree,',
  ),
]
