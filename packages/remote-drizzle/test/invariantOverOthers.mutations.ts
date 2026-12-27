/**
 * An invariant that reads another row, each step of holding it broken in turn:
 * `pnpm mutate packages/remote-drizzle/test/invariantOverOthers.mutations.ts`.
 */
const tests = ['packages/remote-drizzle/test/invariantOverOthers.test.ts']
const edit = (name: string, find: string, replace: string, file = '../src/index.ts') => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit(
    'an update is held to no rule of another row',
    '          ...beside.rules.map(rule => ({ id: leftAt, ...rule })),\n',
    '',
  ),
  edit(
    'an insert is held to no rule of another row',
    '(yield* leftElsewhere(id, elsewhere)).rules.map(rule => ({ id, ...rule }))',
    '[]',
  ),
  edit(
    'a cleared row is held to no rule of another row',
    '          ...(yield* clearsElsewhere(id)),\n',
    '',
  ),
  edit(
    'a row that moved since the row before was read is written',
    '                ...beside.pins,\n',
    '',
  ),
  edit('a cleared link is read as null before too', 'return link === undefined\n', 'return true\n'),
  edit(
    'an insert is judged by what changed, with no row before',
    'judging(of, ensures).filter(held => !DomainEntity.readsBefore(held)),',
    'judging(of, ensures),',
  ),
  edit(
    'a write of nothing that breaks one is not told so',
    'if (retried || Object.keys(set).length === 0) {',
    'if (retried) {',
  ),
  edit(
    'a retry of a change that landed is refused by what it changed',
    '!(retried && ofChange) && ',
    '',
  ),
  edit(
    'a write a rule of another row refused is taken for a miss',
    '} else if (Option.isSome(brokeElsewhere)) return yield* brokeElsewhere.value',
    '}',
  ),
  edit(
    'an insert says no lock can hold what it reads',
    "(write !== 'delete'",
    "(write === 'update'",
  ),
  edit(
    'a memory writer judges by the row as it was',
    "[...store.rows(of.name).filter(row => String(row['id']) !== id), after]",
    'store.rows(of.name)',
    '../../remote-server/src/memoryWriter.ts',
  ),
  edit(
    'the row before is read as the row after',
    '      row: { field: before.field, follow, pointing },',
    '      row: { field: flatRow(change.after).field, follow, pointing },',
    '../../entity/src/evaluate.ts',
  ),
]
