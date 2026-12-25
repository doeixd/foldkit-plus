/**
 * A path from the viewer read by the server, broken in turn:
 * `pnpm mutate packages/remote-drizzle/test/viewerPath.mutations.ts`.
 */
const tests = ['packages/remote-drizzle/test/viewerPath.test.ts']
const file = '../../remote-server/src/index.ts'
const edit = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit(
    'a server serving no row the path reads is made',
    'const unserved = reads.filter(entity => !served.has(entity))',
    'const unserved = reads.filter(() => false)',
  ),
  {
    ...edit(
      'a row the source does not return is read as there',
      'Option.flatMap(records => Option.fromUndefinedOr(records[0]?.values)),',
      'Option.map(records => records[0]?.values ?? {}),',
    ),
    survives:
      "equivalent for a path: a row not returned and a row without the field both read as null, as SQL reads a hidden row's field; the none is for run's other callers",
  },
]
