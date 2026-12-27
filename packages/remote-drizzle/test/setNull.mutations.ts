/**
 * A link a delete clears (#467), each piece broken:
 * `pnpm mutate packages/remote-drizzle/test/setNull.mutations.ts`.
 */
const writerTests = ['packages/remote-drizzle/test/setNull.test.ts']
const guardTests = ['packages/guard/test/setNull.test.ts']
const index = '../src/index.ts'
const bind = '../src/bind.ts'
const server = '../../remote-server/src/index.ts'
const guard = '../../guard/src/serverMembers.ts'
const entity = '../../entity/src/relationMembers.ts'
const client = '../../remote/src/mutation.ts'
const lawTests = [...writerTests, ...guardTests]
const edit = (
  name: string,
  file: string,
  find: string,
  replace: string,
  tests: ReadonlyArray<string> = writerTests,
) => ({ name, edits: [{ file, find, replace }], tests })

export default [
  edit(
    'no link is cleared',
    index,
    '.set({ [clearedKey(edge)]: null })\n            .where(clearedBy([edge], id))',
    '.set({ [clearedKey(edge)]: null })\n            .where(sql`false`)',
  ),
  edit(
    'a link is cleared though the delete misses',
    index,
    'sql`exists (select 1 from ${binding.table} where ${rootWhere ?? sql`1 = 1`})`',
    'sql`1 = 1`',
  ),
  edit(
    'a cleared row hidden from its asker is named',
    index,
    '.select({ id: idColumn(edge.owner), seen: seenFlag(visible) })',
    '.select({ id: idColumn(edge.owner), seen: seenFlag(undefined) })',
  ),
  edit(
    'a cleared row is not held to its rule',
    index,
    '...held.flatMap(({ before }) => before),',
    '',
  ),
  edit(
    'a rule unknown for a cleared row lets it through',
    index,
    'where ${clearedBy(edges, id)} and (${asIs}) is not true',
    'where ${clearedBy(edges, id)} and (${asIs}) = false',
  ),
  edit(
    'what a clear leaves is held to nothing',
    index,
    'const unlinking = Arr.getSomes(held.map(({ after }) => after))',
    'const unlinking: ReadonlyArray<Unlinking> = []',
  ),
  edit(
    'a synchronous driver keeps a clear that leaves what no rule allows',
    index,
    'if (!holds(unlinked(tx, each, unlinkedBy(each, written(done).shown)).all()))',
    'if (false)',
  ),
  edit(
    'an asynchronous driver keeps a clear that leaves what no rule allows',
    index,
    'if (!holds(await unlinked(tx, each, unlinkedBy(each, written(done).shown))))',
    'if (false)',
  ),
  edit(
    'D1 keeps a clear that leaves what no rule allows',
    index,
    '...unlinking.map((each, at) => asked(unlinked(db, each, unlinkedBy(each, read), at))),',
    '',
  ),
  edit(
    'a rule unknown for what a clear leaves lets it through',
    index,
    'where ${amongRows(idColumn(step), ids)} and (${holds}) is not true)',
    'where ${amongRows(idColumn(step), ids)} and (${holds}) = false)',
  ),
  edit(
    'D1 does not ask whether the docs it read are those it clears',
    index,
    'unlinking.some(({ edges }) => edges.includes(each.edge))',
    'false',
  ),
  edit(
    'D1 gives up where a doc moved once',
    index,
    "if (done !== 'moved') return done",
    "if (done !== 'moved') return done\n          break",
  ),
  edit(
    'a link its folder lets go is held to a rule',
    index,
    'edge.entity === entity && DomainEntity.heldToItsOwn(edge)',
    'edge.entity === entity',
  ),
  edit(
    'the guard judges a link its folder lets go',
    guard,
    'if (!Entity.heldToItsOwn(relation)) continue',
    '',
    guardTests,
  ),
  edit(
    'the page judges a link its folder lets go',
    client,
    '.filter(row => row.judged)\n              .map(row =>\n                Option.map(\n                  forbiddenOf(',
    '.map(row =>\n                Option.map(\n                  forbiddenOf(',
    guardTests,
  ),
  edit(
    'the guard asks nothing of what a clear leaves',
    guard,
    'after: all([row]) }',
    'after: Option.none() }',
    guardTests,
  ),
  edit(
    'a delete with only clears runs one statement',
    index,
    'Option.isNone(plan) && clears.length === 0',
    'Option.isNone(plan)',
  ),
  edit(
    "a clear is not held to its row's invariants",
    index,
    '...breaking.map(({ refused }) => sql`not exists (${refused})`),',
    '',
  ),
  edit(
    'an invariant reads a cleared link as it was',
    index,
    '(case when ${pointsAt(edge.column, id)} then null else ${edge.column} end)',
    '${edge.column}',
  ),
  edit(
    'an invariant unknown for a cleared row lets it through',
    index,
    'where ${clearedBy([edge], id)} and (${holds}) is not true',
    'where ${clearedBy([edge], id)} and (${holds}) = false',
  ),
  edit(
    'a clear that breaks an invariant is answered as moved',
    index,
    '          if (found.length > 0)\n            return DeleteOutcome.Referenced({ entity: edge.entity, relation: edge.relation })\n        }\n        if (Option.isNone(when))',
    '        }\n        if (Option.isNone(when))',
  ),
  edit(
    'a refused clear is answered as absent',
    index,
    'if (row === undefined) return DeleteOutcome.Absent()',
    'if (row === undefined || breaking.length > 0) return DeleteOutcome.Absent()',
  ),
  edit('bind clears nothing', bind, '      clears,\n', '      clears: [],\n'),
  edit(
    'a foreign key that sets null binds where the domain clears nothing',
    bind,
    "(action === 'set null' || action === 'set default') && declared !== 'setNull'",
    'false',
  ),
  edit(
    'the writer is never asked to clear',
    server,
    'cleared.length > 0 && writer.clears !== true',
    'false',
  ),
  edit(
    'a cascade into a cleared Entity is let through',
    server,
    'if (Entity.clearing(owner).length > 0) {',
    'if (false) {',
  ),
  edit(
    'the answer does not read a cleared row again',
    server,
    '                        ...cleared,\n',
    '',
    ['packages/remote-server/test/pointed.test.ts'],
  ),
  edit(
    'the guard hands over no clearing rules',
    guard,
    '...(clearJudging.length === 0 ? {} : { clearing }),',
    '',
    guardTests,
  ),
  edit(
    "the guard leaves the link's Unlink rule out",
    guard,
    'before: all([row, ...unlinks.flatMap(Option.toArray)])',
    'before: all([row])',
    guardTests,
  ),
  edit(
    "the guard passes on a writer's clears unasked",
    guard,
    '...(writer.clears === true ? { clears: true } : {}),',
    '',
    guardTests,
  ),
  edit(
    'a required link may be cleared',
    entity,
    "if (onDelete === 'setNull' && options?.optional !== true)",
    'if (false)',
    ['packages/entity/test/cascade.test.ts'],
  ),
  edit('the page shows no link cleared', client, '    ...cleared,\n  ]', '  ]', lawTests),
  edit(
    'the page clears a link to another row',
    client,
    'entry.values[relation.key] !== at',
    'false',
    writerTests,
  ),
  edit(
    "the page lets through a delete a held doc's rules refuse",
    client,
    '.pipe(Option.orElse(clearing))',
    '',
    guardTests,
  ),
]
