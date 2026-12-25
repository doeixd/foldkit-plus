/**
 * An update moves each of its row's revisions on by one, once, and no write
 * names one: `pnpm mutate packages/remote-drizzle/test/revisionMoves.mutations.ts`.
 */
const drizzle = '../src/index.ts'
const memory = '../../remote-server/src/memoryWriter.ts'
const server = '../../remote-server/src/index.ts'
const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests: ['packages/remote-drizzle/test/revisionMoves.test.ts'],
})

export default [
  edit(
    'Drizzle moves only the revision the write expects',
    drizzle,
    '      ...(revisionField === undefined ? {} : { [revisionField]: 1 }),\n',
    '',
  ),
  edit(
    'Drizzle moves only the revision its writer keeps',
    drizzle,
    'onSome: ({ field }) => ({ [field]: 1 })',
    'onSome: () => ({})',
  ),
  edit(
    'memory moves a revision that is both twice',
    memory,
    'Object.fromEntries(on.map(field => [field, 1]))',
    'Object.fromEntries(on.map(field => [field, on.filter(each => each === field).length]))',
  ),
  edit(
    'memory moves only the revision the write expects',
    memory,
    '          ...(revisionField === undefined ? [] : [revisionField]),\n        ].filter(',
    '        ].filter(',
  ),
  edit(
    'a write that names the revision its writer keeps is served',
    server,
    'key === writer.revision || key === write.expect?.field.key',
    'key === write.expect?.field.key',
  ),
  edit(
    'a write that sets the revision it expects is served',
    server,
    'key === writer.revision || key === write.expect?.field.key',
    'key === writer.revision',
  ),
]
