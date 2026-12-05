/**
 * The values `Machine.stepObserved` reports, and their replay.
 * `pnpm mutate packages/metakit/test/observed-values.mutations.ts`.
 */
const edit = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/transitionObserve.ts', find, replace }],
  tests: ['packages/metakit/test/observed-values.test.ts'],
})

export default [
  edit(
    'a membership write reports the list before the step',
    "{ kind: 'membership', path, value: stored(path, after) },",
    "{ kind: 'membership', path, value: stored(path, before) },",
  ),
  edit(
    'a path write reports the list before the step',
    "{ kind: 'path', path, value: stored(path, after) },\n  ]",
    "{ kind: 'path', path, value: stored(path, before) },\n  ]",
  ),
  edit(
    'a keyed field reports the row before the step',
    'Object.hasOwn(updated, field)\n            ? (updated as Record<string, unknown>)[field]',
    'Object.hasOwn(prior, field)\n            ? (prior as Record<string, unknown>)[field]',
  ),
  edit(
    'a keyed field replays onto the first row',
    'const key = list.keyOf(write.key.value)',
    'const key = list.keyOf(list.at(0).pipe(Option.getOrThrow)[write.key.field])',
  ),
  edit('a replay skips the first write', 'writes.reduce<State>(', 'writes.slice(1).reduce<State>('),
  edit(
    'a field the row no longer holds is replayed as undefined',
    'return value === undefined ? rest : { ...rest, [field]: value }',
    'return { ...rest, [field]: value }',
  ),
]
