const mutation = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/keptMake.ts', find, replace }],
  tests: ['packages/metakit/test/kept-sort-snapshot.test.ts'],
})
export default [
  mutation(
    'a sort reopens its window after validation',
    '...(limit === undefined ? {} : { limit }),',
    '...(options?.limit === undefined ? {} : { limit: options.limit }),',
  ),
  mutation(
    'a builder changes source completeness',
    'complete: complete ?? true',
    'complete: options?.complete ?? true',
  ),
  mutation(
    'a sort rereads the length check option',
    '!Number.isInteger(limit)',
    '!Number.isInteger(options?.limit)',
  ),
  mutation(
    'a sort uses the caller clauses after starting the builders',
    'orderBy: clauses.map',
    'orderBy: orderBy.map',
  ),
]
