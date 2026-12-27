/**
 * What an update locks so that its rule holds until it commits, each part broken in turn:
 * `pnpm mutate packages/remote-drizzle/test/heldRows.mutations.ts`. The races of
 * `heldRowsRace.test.ts` need a server, which a mutation run has none of.
 */
const tests = ['packages/remote-drizzle/test/heldRows.test.ts']
const edit = (name: string, find: string, replace: string, file = '../src/heldRows.ts') => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit('no row is locked', ' for share`', '`'),
  edit(
    'a rule is taken to hold whatever is missing',
    "kept === 'true'\n            ? Option.none()",
    'true\n            ? Option.none()',
  ),
  edit('a not keeps what it is asked of', 'return under(flipped[kept])', 'return under(kept)'),
  edit(
    'a null field of no row is taken for one of a row',
    "return kept === 'false'",
    'return true',
  ),
  edit(
    'a value there is taken for one that may be missing',
    "return kept === 'false'",
    'return false',
  ),
  edit(
    'only the first rule of a body is asked',
    'body.where.map(restsIn)',
    'body.where.slice(0, 1).map(restsIn)',
  ),
  edit(
    'a rule locks cannot hold is locked for all the same',
    'if (bodies.some(({ query }) => Option.isSome(restsOnMissing(query)))) return Option.none()',
    '',
  ),
  edit(
    'only the end of a path is locked',
    'for (const [index, relation] of via.entries()) {\n      at = reachedTable(at, relation.target().identity, rule)\n',
    'for (const [index, relation] of via.entries()) {\n      at = reachedTable(at, relation.target().identity, rule)\n      if (index < via.length - 1) continue\n',
  ),
  edit(
    'every row an exists could find is locked',
    '...compilePredicates(Option.toArray(where), at, input, rule),',
    '',
  ),
  edit(
    'the row it was judged by before is not locked',
    '? yield* lockable(asIs, required)',
    '? Option.none<Holding>()',
    '../src/index.ts',
  ),
  edit(
    'a serializable writer locks too',
    "options.isolation === 'serializable' ||\n    parentLock !== undefined",
    'parentLock !== undefined',
    '../src/index.ts',
  ),
]
