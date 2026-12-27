/** `pnpm mutate packages/sync/test/jsonKinds.mutations.ts`. */
const tests = ['packages/sync/test/jsonKinds.test.ts']
const one = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  one(
    'a Message is stored as its Schema encodes it',
    '../src/sync.ts',
    'const encodeMessage = Schema.encodeSync(Message)',
    'const encodeMessage = Schema.encodeSync(messages.current)',
  ),
  one(
    'the shared state is stored as its Schema encodes it',
    '../src/sync.ts',
    'const encodeShared = Schema.encodeSync(SharedForm)',
    'const encodeShared = Schema.encodeSync(definition.shared)',
  ),
  one(
    'a Message with no JSON form is not refused by the document’s name',
    '../src/sync.ts',
    'if (definition.migrations === undefined) jsonForm(',
    'if (false) jsonForm(',
  ),
  one(
    'an upcast hands `up` the stored form',
    '../src/migrations.ts',
    'steps[at]!.up!(from.own(from.normalize(value)))',
    'steps[at]!.up!(from.normalize(value))',
  ),
  one(
    'an unread entry is not named',
    '../../durable/src/journal.ts',
    'journalError(unreadEntry(row.sequence, row.op_id), cause)',
    "journalError('Could not read the log', cause)",
  ),
  one(
    'an unread entry tells the codec’s words, which quote what it holds',
    '../../durable/src/journal.ts',
    'journalError(unreadEntry(row.sequence, row.op_id), cause)',
    'journalError(unreadEntry(row.sequence, row.op_id) + String(cause), cause)',
  ),
]
