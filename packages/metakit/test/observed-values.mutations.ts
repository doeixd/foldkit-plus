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
    "{ kind: 'membership', path, value: after },",
    "{ kind: 'membership', path, value: prior },",
  ),
  edit(
    'a path write reports the list before the step',
    "{ kind: 'path', path, value: after }",
    "{ kind: 'path', path, value: prior }",
  ),
  edit(
    'a keyed field reports the row before the step',
    "kind: 'keyed-field', value: record[field]",
    "kind: 'keyed-field', value: priorRecord[field]",
  ),
  edit(
    'a keyed field replays onto the first row',
    'const key = list.keyOf(targetKey.value)',
    'const key = list.keyOf(list.at(0).pipe(Option.getOrThrow)[targetKey.field])',
  ),
  edit('a replay skips the first write', 'writes.reduce<State>(', 'writes.slice(1).reduce<State>('),
  edit(
    'a field the row no longer holds is replayed as undefined',
    '  const { [field]: _, ...rest } = record\n  return rest',
    '  return { ...record, [field]: undefined }',
  ),
]
