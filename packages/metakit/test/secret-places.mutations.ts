/** `pnpm mutate packages/metakit/test/secret-places.mutations.ts`. */
const each = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests: ['packages/metakit/test/secret-places.test.ts'],
})

/** What `secret-stays-out.test.ts` holds. */
const out = (...args: Parameters<typeof each>) => ({
  ...each(...args),
  tests: ['packages/metakit/test/secret-stays-out.test.ts'],
})

export default [
  out(
    'a segment is replayed with what stands for its secrets',
    'historyMigrate',
    'return foldEntries(machine, segment.start, segment.entries, applyRecorded)',
    'return foldEntries(machine, segment.start, segment.entries, (schema, state, writes) =>\n    applyWrites(state, writes, livePlanOf(schema)),\n  )',
  ),
  out(
    'a transform computes with a secret the segment does not hold',
    'historyMigrate',
    'applyWrites(state, writes, livePlanOf(schema)),',
    'applyRecorded(schema, state, writes),',
  ),
  out(
    'the writes of a history are applied with what stands for a secret',
    'transitionObserve',
    'if (holdsStandIn(writes)) {',
    'if (false) {',
  ),
  out(
    'a place is read again at each use, and may be a number',
    'transitionObserveReplay',
    'const path = takenSegments(write.path)',
    'const path = write.path',
  ),
  out(
    'only the write itself is asked',
    'redactedStandIn',
    'holdsPart(write.value, isStandIn)',
    'isStandIn(write.value)',
  ),
  out('a list is not looked into', 'heldParts', 'if (within(item, value)) return true', ''),
  out(
    'a record is asked for its text keys alone',
    'heldParts',
    'for (const key of Reflect.ownKeys(value)) {',
    'for (const key of Object.keys(value)) {',
  ),
  out(
    'what is no list and no plain record is not looked into',
    'heldParts',
    'return partsOf(value).some(([, held]) => within(held, value))',
    'return false',
  ),
  out(
    'one that holds itself is asked for ever',
    'heldParts',
    'if (seen.has(value)) return false',
    '',
  ),
  out(
    'a caller is not told that a secret has no content',
    'redactedStandIn',
    'Redacted.value(value) === GONE',
    'Redacted.value(value) !== GONE',
  ),
  out(
    'a history read from a text is replayed',
    'historyApplied',
    'if (!isBrandedHistory(history)) {',
    'if (false) {',
  ),
  each(
    'a write is read back with its secret absent',
    'historyValueCodec',
    "decodeWrite(stateAst, w, 'stand-in')",
    "decodeWrite(stateAst, w, 'absent')",
  ),
  each(
    'a journal asks no more than whether each has a secret',
    'journalVerify',
    'return liveDifference(expected, answered, { secrets: { withheld }, unread: ',
    'if (holdsSecret(expected) && holdsSecret(answered)) return (withheld(), Option.none())\n    return liveDifference(expected, answered, { secrets: { withheld }, unread: ',
  ),
  each(
    'a journal does not ask of an answer with a secret where the log has none',
    'journalVerify',
    'holdsStandIn(outcome.writes) || holdsSecret(held)',
    'holdsStandIn(outcome.writes)',
  ),
  each(
    'a journal does not ask of an answer with none where the log has a secret',
    'journalVerify',
    'holdsStandIn(outcome.writes) || holdsSecret(held)',
    'holdsSecret(held)',
  ),
  each(
    'a journal does not say that a secret was not compared',
    'journalVerify',
    'if (withheld) tally',
    'if (withheld && false) tally',
  ),
]
