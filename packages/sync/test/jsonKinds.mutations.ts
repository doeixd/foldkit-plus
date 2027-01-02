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
    'a variant that is never written is judged too',
    '../src/written.ts',
    'if (unwritten) return member',
    'if (unwritten && false) return member',
  ),
  one(
    'a written variant with no JSON form is let be',
    '../src/written.ts',
    'if (unwritten) return member',
    'return member',
  ),
  one(
    'every variant is taken for written',
    '../src/make.ts',
    'Option.some(new Set([...durableTags, ...serverTags])),',
    'Option.none(),',
  ),
  one(
    'a server-only variant is taken for unwritten',
    '../src/make.ts',
    'Option.some(new Set([...durableTags, ...serverTags])),',
    'Option.some(new Set(durableTags)),',
  ),
  one(
    'an old version is not judged where the document is defined',
    '../src/migrations.ts',
    'const readers = steps.map(({ schema }, at) => readerOf(schema, formOf(at + 1, schema)))',
    'const readers = steps.map(({ schema }, at) => readerOf(schema, at + 1 < steps.length ? schema : formOf(at + 1, schema)))',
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
