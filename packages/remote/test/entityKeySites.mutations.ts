const tests = ['packages/remote/test/entityKeySites.test.ts']

const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit(
    'a joining row is scanned by the raw name',
    '../src/impact.ts',
    'const prefix = entityKeyPrefix(entity)',
    'const prefix = `${entity}:`',
  ),
  edit(
    'a placed row takes its id from the raw name',
    '../src/placement.ts',
    'const prefix = entityKeyPrefix(body.entity.name)',
    'const prefix = `${body.entity.name}:`',
  ),
  edit(
    'an exists scans the raw owner',
    '../src/mutation.ts',
    'key.startsWith(entityKeyPrefix(member.owner))',
    'key.startsWith(`${member.owner}:`)',
  ),
  edit(
    'a delete clears links by the raw owner',
    '../src/mutation.ts',
    '!held.startsWith(entityKeyPrefix(owner.name))',
    '!held.startsWith(`${owner.name}:`)',
  ),
  edit(
    'a cascade scans the raw owner',
    '../src/mutation.ts',
    '!held.startsWith(entityKeyPrefix(owner))',
    '!held.startsWith(`${owner}:`)',
  ),
  edit(
    'a row tag leaves the name raw',
    '../src/edgeCache.ts',
    '`row:${entityKey(entity, id)}`',
    '`row:${entity}:${id}`',
  ),
]
