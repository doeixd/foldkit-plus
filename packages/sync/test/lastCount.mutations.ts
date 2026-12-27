/**
 * The end of a replica's counters, unguarded in turn:
 * `pnpm mutate packages/sync/test/lastCount.mutations.ts`.
 */
const tests = ['packages/sync/test/lastCount.test.ts']
const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})

export default [
  edit(
    'a counter steps past the last',
    'sync.ts',
    'state[counter] < Number.MAX_SAFE_INTEGER',
    'state[counter] <= Number.MAX_SAFE_INTEGER',
  ),
  edit(
    'the step to the last is refused',
    'sync.ts',
    'state[counter] < Number.MAX_SAFE_INTEGER',
    'state[counter] < Number.MAX_SAFE_INTEGER - 1',
  ),
  edit(
    'a revision is any number',
    'sync.ts',
    'revision: counterFrom(0),',
    'revision: Schema.Number,',
  ),
  edit(
    'a dismissal steps its revision unasked',
    'sync.ts',
    "{ ...current, revision: yield* after(current, 'revision') }",
    '{ ...current, revision: current.revision + 1 }',
  ),
  edit(
    'a counter here goes past the journal’s',
    'ids.ts',
    'Schema.Number.check(Schema.isInt(), Schema',
    'Schema.Number.check(Schema',
  ),
  edit(
    'a full document fails the exchange',
    'journal.ts',
    "            JournalFullError: () =>\n              Effect.sync(() => invalid(operation.opId, 'The document takes no more changes')),\n",
    '',
  ),
]
