/**
 * The end of a document's positions, unguarded in turn:
 * `pnpm mutate packages/durable/test/lastPosition.mutations.ts`.
 */
const tests = ['packages/durable/test/lastPosition.test.ts']
const edit = (name: string, find: string, replace: string, file = '../src/journal.ts') => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit(
    'the step past the last position is not refused by name',
    'if (cursor === LAST_POSITION)',
    'if (cursor > LAST_POSITION)',
  ),
  edit(
    'the last position itself is refused',
    'if (cursor === LAST_POSITION)',
    'if (cursor >= LAST_POSITION - 1)',
  ),
  edit(
    'a position is any number',
    'const Position = Schema.Number.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))',
    'const Position = Schema.Number',
    '../src/ids.ts',
  ),
  edit(
    'a stored cursor that is no position is a defect',
    'return yield* positionOf(toCursor, rows[0]?.cursor ?? 0)',
    'return toCursor(rows[0]?.cursor ?? 0)',
  ),
  edit(
    'a stored floor that is no position is a defect',
    'return yield* positionOf(toSequence, rows[0]?.compact_before ?? 0)',
    'return toSequence(rows[0]?.compact_before ?? 0)',
  ),
  edit(
    'a floor a read meets that is no position is a defect',
    'const floor = yield* positionOf(toSequence, documents[0]?.compact_before ?? 0)',
    'const floor = toSequence(documents[0]?.compact_before ?? 0)',
  ),
  edit(
    'a floor a compaction meets that is no position is a defect',
    'const compactBefore = yield* positionOf(toSequence, documents[0]?.compact_before ?? 0)',
    'const compactBefore = toSequence(documents[0]?.compact_before ?? 0)',
  ),
  edit(
    'a stored sequence that is no position is a defect',
    'const sequence = yield* positionOf(toSequence, row.sequence)',
    'const sequence = toSequence(Number(row.sequence))',
  ),
  edit(
    'a named cursor that is no position is a defect',
    'cursor: yield* positionOf(toCursor, row.cursor),',
    'cursor: toCursor(Number(row.cursor)),',
  ),
]
