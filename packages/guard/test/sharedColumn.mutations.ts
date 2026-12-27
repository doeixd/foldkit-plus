/**
 * What makes a column with two names one value to its rules, broken in turn:
 * `pnpm mutate packages/guard/test/sharedColumn.mutations.ts`.
 */
const guard = '../src/serverMembers.ts'
const server = '../../remote-server/src/sharedMembers.ts'
const drizzle = '../../remote-drizzle/src/index.ts'
const edit = (
  name: string,
  file: string,
  find: string,
  replace: string,
  tests: ReadonlyArray<string>,
) => ({
  name,
  edits: [{ file, find, replace }],
  tests: tests.map(test => `packages/guard/test/${test}.test.ts`),
})
const writes = ['sharedColumn']
const reads = ['sharedRead']
const drawn = ['torture-shared']

export default [
  edit(
    'no two members are one value',
    '../../remote-drizzle/src/members.ts',
    'filter(names => names.length > 1)',
    'filter(names => names.length > 9)',
    drawn,
  ),
  edit(
    'a write is held to the rules of the name it uses',
    guard,
    'const names = named.all(written)',
    'const names = [...written]',
    writes,
  ),
  edit(
    'the row a write leaves has the old value under the other name',
    guard,
    'const after = left.with(\n      throughout({',
    'const after = left.with(\n      Object.assign({}, {',
    writes,
  ),
  edit(
    'a link moved by a sum or a computation is not asked of the row before',
    guard,
    'yield* require(linking(moving, was, after), before, principal)',
    'yield* Effect.void',
    writes,
  ),
  edit(
    'a new row is judged under the names given',
    guard,
    'const proposed = StoredRow.of(throughout(given))',
    'const proposed = StoredRow.of(given)',
    writes,
  ),
  edit(
    'one change is undone under one name',
    guard,
    'named.all([member]).reduce(',
    '[member].reduce(',
    drawn,
  ),
  edit(
    'a link cleared is not held to its field’s rule',
    guard,
    'const unlinks = [...links, ...members.map(rule => Option.some(asked(rule, rule.member)))]',
    'const unlinks = links',
    writes,
  ),
  edit(
    'a refusal gives the words of a name its writer may not read',
    guard,
    '!written.has(member) && Option.exists(enforced(of),',
    'false && Option.exists(enforced(of),',
    reads,
  ),
  edit(
    'a value held back under one name is sent under the other',
    guard,
    'const hidden = new Set(names.all(refusing.map(({ member }) => member)))',
    'const hidden = new Set(refusing.map(({ member }) => member))',
    reads,
  ),
  edit(
    'a list may be ordered by the other name',
    guard,
    'hides: names.all(members.map(({ member }) => member)),',
    'hides: members.map(({ member }) => member),',
    reads,
  ),
  edit(
    'a write or a query may read the other name',
    guard,
    'names.all([member]).some(name => readRuled(attachment, name))',
    'readRuled(attachment, member)',
    reads,
  ),
  edit(
    'a writer may say less than the Source of what is one value',
    guard,
    'reads === undefined || read === written',
    'reads !== undefined || read === written',
    reads,
  ),
  edit(
    '`authorize` holds back a name and not its value',
    server,
    'names.all([field]).every(name => permitted.has(name))',
    'permitted.has(field)',
    reads,
  ),
  edit(
    'a number is kept as text under a field’s name',
    server,
    "typeof value === 'string' && !stored(value) ? Number(value) : value",
    'value',
    drawn,
  ),
  edit(
    'the writer does not say what is one value',
    drizzle,
    'return of === undefined ? [] : sharedMembersOf(of)',
    'return []',
    writes,
  ),
  edit(
    'the Source does not say what is one value',
    drizzle,
    'sharedMembers: sharedMembersOf(binding),',
    'sharedMembers: [],',
    reads,
  ),
]
