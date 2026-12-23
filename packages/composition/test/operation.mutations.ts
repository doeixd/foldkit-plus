/**
 * What the seeded walk over a Document draws:
 * `pnpm mutate packages/composition/test/operation.mutations.ts`.
 */
const edit = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: './operation.test.ts', find, replace }],
  tests: ['packages/composition/test/operation.test.ts'],
})

export default [
  edit(
    'the walk draws from the low bits, which repeat',
    'Math.floor((seed / 2147483648) * limit)',
    'seed % limit',
  ),
  edit('the walk copies a node with no new ids', 'under(copied).map(', '[].map('),
]
