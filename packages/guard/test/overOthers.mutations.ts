/**
 * A guard over another row held to its writer's store, each refusal path
 * broken in turn: `pnpm mutate packages/guard/test/overOthers.mutations.ts`.
 */
const server = '../src/serverMembers.ts'
const tests = ['packages/guard/test/overOthers.test.ts']
const edit = (name: string, find: string, replace: string, file = server) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit(
    "an update's rule over another row asks nothing of the store",
    "  const updating = overOthers(entity, 'Update', 'update')\n",
    '  const updating: ReadonlyArray<StoreRequirement> = []\n',
  ),
  edit(
    "a delete's own rule over another row asks nothing of the store",
    "    ...overOthers(entity, 'Delete', 'delete'),\n",
    '',
  ),
  edit(
    "a taken row's Delete rule over another row asks nothing of the store",
    "    ...judging.flatMap(child => overOthers(child, 'Delete', 'delete')),\n",
    '',
  ),
  edit(
    "an unlinked row's Update rule over another row asks nothing of the store",
    "    ...clearJudging.flatMap(({ child }) => overOthers(child, 'Update', 'delete')),\n",
    '',
  ),
  edit(
    'a rule its writer keeps true still asks the store',
    'writer.mayLapse?.(query, write) ?? [',
    '[',
  ),
  edit(
    'a rule asks nothing of the store of a writer that says nothing of it',
    "            'it reads another row, which a concurrent write can change',\n",
    '',
  ),
  edit(
    'the clear of a link is taken for an update of its own',
    "overOthers(child, 'Update', 'delete')",
    "overOthers(child, 'Update', 'update')",
  ),
  edit(
    'a rule that can hold because a row is missing is taken as held',
    '? Option.toArray(restsOnMissing(body))',
    '? []',
    '../../remote-drizzle/src/index.ts',
  ),
  edit("the guard drops its writer's own needs", '      ...(writer.needs?.(write) ?? []),\n', ''),
  edit(
    "the guard's rules are taken as read before the write",
    "  const judged = writer.judgesInStatement === true ? 'in-statement' : 'read-first'\n",
    "  const judged = 'read-first'\n",
  ),
  edit(
    "the guard's rules are taken as judged in the statement whatever its writer says",
    "  const judged = writer.judgesInStatement === true ? 'in-statement' : 'read-first'\n",
    "  const judged = 'in-statement'\n",
  ),
  edit(
    'an insert is held to the rules of an update',
    '          Insert: () => [],\n',
    '          Insert: () => updating,\n',
  ),
  edit(
    'a rule over another row is judged from the row read, not in the statement',
    '        reachesOther(each.guard)\n          ? each\n',
    '        reachesOther(each.guard)\n          ? always\n',
    '../src/condition.ts',
  ),
]
