/** `pnpm mutate packages/metakit/test/secret-step-once.mutations.ts`. */
const each = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests: ['packages/metakit/test/secret-step-once.test.ts'],
})

export default [
  each(
    'a step that writes a secret runs again for its writes',
    'historyRecord',
    '            Result.try(() => writesWithoutContent(transition, state, stepped.state)),',
    '            Result.try(() => writesWithoutContent(transition, state, Result.getOrThrow(stepObserving(transition, state, input, supplied, options)).state)),',
  ),
  each(
    'a step that writes a secret has no writes',
    'historyRecord',
    'writes: Option.isNone(unobservable)\n        ? Option.some(writes)',
    'writes: Option.isNone(unobservable) || true\n        ? Option.map(unobservable, () => writes)',
  ),
]
