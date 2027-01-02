/**
 * What is refused of a member a Source or a writer names, each check broken in
 * turn: `pnpm mutate packages/remote-server/test/memberRefs.mutations.ts`.
 */
const names = '../src/sharedMembers.ts'
const server = '../src/index.ts'
const tests = ['packages/remote-server/test/memberRefs.test.ts']
const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit('a member of another Entity is taken', names, 'if (owner.name !== of)', 'if (false)'),
  edit(
    'a member the Entity does not declare is taken',
    names,
    'declared !== undefined && !Object.hasOwn(declared, key)',
    'false',
  ),
  edit('a second entry replaces the first', server, 'if (through.has(key))', 'if (false)'),
  edit(
    'each Entity is given the lists of all',
    names,
    'named.filter(({ of }) => of === entity)',
    'named',
  ),
]
