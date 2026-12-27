/**
 * A relation's list telling what it is ordered by to who may not read it, by
 * each way a row reaches them:
 * `pnpm mutate packages/remote-server/test/relationAsks.mutations.ts`.
 */
const edit = (name: string, find: string, replace: string, file = '../src/index.ts') => ({
  name,
  edits: [{ file, find, replace }],
  tests: ['packages/remote-server/test/relationAsks.test.ts'],
})

export default [
  edit(
    'a source may order a relation by what nothing serves',
    'if (unserved.length === 0) continue',
    'continue',
  ),
  edit(
    'a read answers a withheld relation',
    'field => !hidden.has(field),\n          )\n          const allowedSet',
    '() => true,\n          )\n          const allowedSet',
  ),
  edit(
    'a live source is asked for one',
    'requirements: requirements.filter(',
    'requirements: payload.requirements.filter(',
  ),
  edit(
    'a hub reads one',
    'options.live.subscribe({\n                  requirements,',
    'options.live.subscribe({\n                  requirements: payload.requirements,',
  ),
  edit('a page of one is not taken for it', '!hidden.has(aliasedField(name))', '!hidden.has(name)'),
  edit(
    'one is reached below another row',
    'Effect.map(withoutWithheld(server, relation, principal), slice',
    'Effect.map(Effect.succeed(relation), slice',
  ),
  edit('a write hands one back', 'filter(key => !hidden.has(key))', 'filter(() => true)'),
  edit(
    'an answer that withheld one is kept for everyone',
    '...(source?.asks?.get(field) ?? []).map(({ entity }) => entity),',
    '',
    '../src/edgeCache.ts',
  ),
  edit(
    'a member no relation is ordered by is disclosed',
    'const stale = staleIn(said, Object.values(orders).flat())',
    'const stale: ReadonlyArray<string> = []',
    '../src/asks.ts',
  ),
  edit(
    'a disclosed member is asked of',
    '[relation, undisclosed(said, asked)]',
    '[relation, asked]',
    '../src/asks.ts',
  ),
]
