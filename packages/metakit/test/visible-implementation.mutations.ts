const mutation = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/journalVisibleCore.ts', find, replace }],
  tests: ['packages/metakit/test/visible-implementation.test.ts'],
})

export default [
  mutation(
    'the foreign table never invalidates a retained result',
    'if (prior.foreign === foreign)',
    'if (true)',
  ),
  mutation(
    'a rebase reuses the old row implementation',
    'previous === undefined || previous.foreign !== foreign',
    'previous === undefined',
  ),
  mutation(
    'the new implementation reads only the confirmed state',
    'if (visible.state === visible.base)',
    'if (true)',
  ),
]
