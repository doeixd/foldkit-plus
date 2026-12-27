/**
 * Which rows are seen through a link, each step of the one answer broken in turn:
 * `pnpm mutate packages/guard/test/throughLink.mutations.ts`.
 */
const through = '../../remote-drizzle/src/through.ts'
const source = '../../remote-drizzle/src/index.ts'
const memory = '../../remote-server/src/index.ts'
const drizzle = '../src/drizzleMembers.ts'
const guard = '../src/serverMembers.ts'
const tests = ['packages/guard/test/throughLink.test.ts']
const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit(
    'the rule of a link is not asked',
    through,
    'return visible === undefined ? [] : [visible]',
    'return []',
  ),
  edit(
    'the rows between are not held to their own rule',
    through,
    'const rows = bound === target || untold.length === 0 ? undefined : bound.visible',
    'const rows = undefined as Visible | undefined',
  ),
  edit(
    'one link disclosed tells of a row between',
    through,
    'const rows = bound === target || untold.length === 0',
    'const rows = bound === target || untold.length < columns.length',
  ),
  edit(
    'the rows listed are held to no rule of their own',
    through,
    'return and(yield* visibleFor(found.target, principal), ...admits)',
    'return and(...admits)',
  ),
  edit(
    'a filter over another row is answered without its rule',
    through,
    'admitted === undefined || joined',
    'admitted !== null',
  ),
  edit(
    'nothing is told of for being disclosed',
    through,
    'const untold = columns.filter(column => !discloses.some(said => names(said, column, bound)))',
    'const untold = columns',
  ),
  edit(
    'the viewer’s link of an exists is not asked about',
    through,
    '...(viewer === undefined ? [] : [viewer.column]),',
    '',
  ),
  edit(
    'what a list is filtered by is not asked about',
    through,
    '...columnsIn(relation.where),',
    '',
  ),
  edit(
    'a query reaches a row by a link its reader may not read',
    source,
    '[visible, ...rules.of(owner)]',
    '[visible]',
  ),
  edit(
    'a query lists a row by a link its reader may not read',
    source,
    '...(linkRules?.followed ?? []),',
    '',
  ),
  edit(
    'a query’s discloses opens no link',
    source,
    'reachedRules(options.entity, body, options.discloses ?? [])',
    'reachedRules(options.entity, body, [])',
  ),
  edit(
    'what a list is found by is stale to disclose',
    source,
    '!seen.discloses(said) ||',
    'false ||',
  ),
  edit(
    'an exists is not held to the link',
    source,
    'pointsAt(viewing.column, reader.value),\n                    ...shown,',
    'pointsAt(viewing.column, reader.value),',
  ),
  edit('a count is not held to the link', source, 'computed.where, ...shown)', 'computed.where)'),
  edit(
    'one of the rules of a link is enough',
    drizzle,
    'principal => policy.readMembers(entity, principal, members),',
    'principal => Effect.map(policy.readMembers(entity, principal, members), all => all.slice(1)),',
  ),
  edit(
    'memory lists by a link its reader may not read',
    memory,
    'if (back.length > 0) return readable(listed.entity, row, back)',
    'if (back.length > 0) return true',
  ),
  edit(
    'memory lists by a row between its reader may not read',
    memory,
    'return joining.length === 0 || joining.includes(true)',
    'return true',
  ),
  edit(
    'memory counts by the value it was given',
    memory,
    'readable.everyRowOf?.(relation.owner.name, [relation.key]) === true',
    'readable.everyRowOf !== undefined',
  ),
  edit(
    'memory asks an exists nothing of its viewer’s link',
    memory,
    'pointing(relation, [by.key])',
    'pointing(relation)',
  ),
  edit(
    'memory knows no rule of a link',
    guard,
    '.filter(({ member }) => members.includes(member))',
    '.filter(() => false)',
  ),
]
