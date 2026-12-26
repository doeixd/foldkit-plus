/**
 * Each place the server names a row to dedupe it within one call, broken in
 * turn to the raw `${entity}:${id}`:
 * `pnpm mutate packages/remote-server/test/entityKeyCollision.mutations.ts`.
 */
const file = '../src/index.ts'
const tests = ['packages/remote-server/test/entityKeyCollision.test.ts']

const site = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  site(
    'a live refresh finds its subscribers by the raw key',
    'const key = entityKey(ref.entity, ref.id)\n        const source = sources.get(ref.entity)',
    'const key = `${ref.entity}:${ref.id}`\n        const source = sources.get(ref.entity)',
  ),
  site(
    'a subscription selects rows by the raw key',
    'const key = entityKey(requirement.entity, requirement.id)',
    'const key = `${requirement.entity}:${requirement.id}`',
  ),
  site(
    'an answer names its rows by the raw key',
    'const key = entityKey(entity, id)\n      const row = named.get(key)',
    'const key = `${entity}:${id}`\n      const row = named.get(key)',
  ),
  site(
    'an answer deletes a named row by the raw key',
    'named.delete(entityKey(gone.entity, gone.id))',
    'named.delete(`${gone.entity}:${gone.id}`)',
  ),
  site(
    'an answer finds the rows a read reached by the raw key',
    'const reached = new Set(read.entities.map(row => entityKey(row.entity, row.id)))',
    'const reached = new Set(read.entities.map(row => `${row.entity}:${row.id}`))',
  ),
  site(
    'an answer keeps the requests the read reached by the raw key',
    'reached.has(entityKey(request.entity, request.id)))',
    'reached.has(`${request.entity}:${request.id}`))',
  ),
  site(
    'an answer collects the unreached rows by the raw key',
    '.map(request => entityKey(request.entity, request.id))\n        .filter',
    '.map(request => `${request.entity}:${request.id}`)\n        .filter',
  ),
  site(
    'an answer drops the unreached rows settled by the raw key',
    '!unreached.has(entityKey(row.entity, row.id))',
    '!unreached.has(`${row.entity}:${row.id}`)',
  ),
  site(
    'a read settles a row by the raw key',
    'const key = entityKey(entity, id)\n        const entry = settled.get(key)',
    'const key = `${entity}:${id}`\n        const entry = settled.get(key)',
  ),
  site(
    'a read looks up a followed row by the raw key',
    'const key = entityKey(relation.entity, ref.id)',
    'const key = `${relation.entity}:${ref.id}`',
  ),
  site(
    'a read records a fetched row by the raw key',
    'const key = entityKey(name, record.id)',
    'const key = `${name}:${record.id}`',
  ),
  site(
    'a read skips a followed row it has by the raw key',
    'fetched.get(entityKey(request.entity, request.id))',
    'fetched.get(`${request.entity}:${request.id}`)',
  ),
]
