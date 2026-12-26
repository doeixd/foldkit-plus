/**
 * A cursor telling the value of an order its reader is not shown, or placing a
 * guess at one: `pnpm mutate packages/remote-drizzle/test/orderTells.mutations.ts`.
 */
const edit = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/index.ts', find, replace }],
  tests: ['packages/remote-drizzle/test/orderTells.test.ts'],
})

export default [
  edit('a disclosed order mints values', 'asks.ordersByDisclosed ||', 'false ||'),
  edit(
    'an order in SQL mints values',
    '(ownOrder !== undefined && orderBy.some(({ key }) => !is(key, Column)))',
    'false',
  ),
  edit(
    'a guess is placed',
    'byId ? Effect.fail(unminted) : Effect.succeed(values)',
    'Effect.succeed(values)',
  ),
  edit('a column no field is bound to is not told of', '`column "${column.name}"`', "'id'"),
]
