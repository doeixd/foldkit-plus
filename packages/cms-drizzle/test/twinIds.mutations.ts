/**
 * A content row taken for the one whose id its column finds equal:
 * `pnpm mutate packages/cms-drizzle/test/twinIds.mutations.ts`.
 */
const edit = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/index.ts', find, replace }],
  tests: ['packages/cms-drizzle/test/slug.test.ts'],
})

export default [
  edit(
    'both rows go off show',
    '.set({ [shown.key]: null })\n              .where(isRow(served.binding.columns.id!, targetId))',
    '.set({ [shown.key]: null })\n              .where(eq(served.binding.columns.id!, targetId))',
  ),
  edit(
    'the address the other holds is free',
    'sql`not ${isRow(id, entry.targetId!)}`',
    'sql`${id} <> ${entry.targetId!}`',
  ),
]
