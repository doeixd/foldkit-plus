/**
 * What a hidden link is told by, and which operations a rule may use, each
 * step broken in turn: `pnpm mutate packages/guard/test/answeredThrough.mutations.ts`.
 */
const server = '../src/serverMembers.ts'
const through = '../../remote-drizzle/src/through.ts'
const tests = ['packages/guard/test/answeredThrough.test.ts']
const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit('nothing is said of a hidden link', server, ', ...throughProblems]', ']'),
  edit(
    'a link with no Read rule is asked about too',
    server,
    '!undecided(of, member) || !hidesFromReach(from)',
    '!undecided(of, member)',
  ),
  edit(
    'a Read entry of its own is no decision',
    server,
    'return !Option.exists(attachment, each => readDecided(each, member))',
    'return true',
  ),
  edit(
    'only an entry some reader fails is a decision',
    '../src/attach.ts',
    "  Option.isSome(surfaceOf(attachment, { _tag: 'Member', member, interaction: 'Read' })) ||\n",
    '  readRuled(attachment, member) ||\n',
  ),
  edit(
    'a member the Source leaves out is asked about',
    server,
    'source === undefined || source.fields?.has(member) === false',
    'source === undefined',
  ),
  edit(
    'what a Source says it answers from is not read',
    server,
    '[...(source.through ?? [])].flatMap(([member',
    'new Array<readonly [string, ReadonlyArray<MemberRef>]>().flatMap(([member',
  ),
  edit(
    'a list whose Source says nothing passes in silence',
    server,
    '?.through?.has(key) !== true',
    '?.through?.has(key) === false',
  ),
  edit('a list is asked about whatever has a rule', server, '        holds &&\n', ''),
  edit(
    'a join table is not asked about',
    server,
    '[of, listed].every(end => targets.some(target => Entity.same(target, end)))',
    'false',
  ),
  edit(
    'a Source may say it answers from what does not exist',
    server,
    'known !== undefined && !Object.hasOwn(known.members, key)',
    'false',
  ),
  edit(
    'a declared count is not read from its Entity',
    server,
    'Count: ({ relation }) => isIt(relation),',
    'Count: () => false,',
  ),
  edit(
    'a declared exists is not read from its Entity',
    server,
    'isIt(relation) || isIt(viewer)',
    'false',
  ),
  edit(
    'a rule is held to what one row can be asked',
    server,
    'Query.unsupported(guard.query, ruleOperations, policy.operators)',
    'Query.unsupported(guard.query, supported, policy.operators)',
  ),
  edit("a count's own filter is not read", through, '                ...columnsIn(where),\n', ''),
  edit("a list's own filter is not read", through, '        ...columnsIn(relation.where),\n', ''),
  edit(
    "an exists's reader is not read",
    through,
    '...(viewer === undefined ? [] : [viewer.column]),',
    '',
  ),
  edit(
    'a join table is read by the side that asks alone',
    through,
    '[relation.localColumn, relation.foreignColumn]',
    '[relation.localColumn]',
  ),
]
