const tests = ['packages/remote/test/entityKey.test.ts']
const store = '../src/storeKey.ts'
const held = '../src/held.ts'

const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit(
    'literal percent escapes collide with encoded colons',
    store,
    "entity.replaceAll('%', '%25')",
    'entity',
  ),
  edit('a name can contain the separator', store, ".replaceAll(':', '%3A')", ''),
  edit('refs leave the name escaped', store, "name.includes('%')", 'false'),
  edit(
    'refs decode literal escapes twice',
    store,
    "name.replaceAll('%3A', ':').replaceAll('%25', '%')",
    "name.replaceAll('%25', '%').replaceAll('%3A', ':')",
  ),
  edit(
    'refs consume part of a colon-bearing id',
    store,
    "encoded.indexOf(':')",
    "encoded.lastIndexOf(':')",
  ),
  edit(
    'matching scans a raw name',
    '../src/matching.ts',
    'entityKeyPrefix(body.entity.name)',
    '`${body.entity.name}:`',
  ),
  edit(
    'reverse links scan a raw owner',
    held,
    'entityKeyPrefix(relation.owner.name)',
    '`${relation.owner.name}:`',
  ),
  edit('held rows scan a raw name', held, 'entityKeyPrefix(entity.name)', '`${entity.name}:`'),
]
