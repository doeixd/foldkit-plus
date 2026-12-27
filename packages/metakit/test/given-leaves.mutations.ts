/**
 * The small modules a written value passes: which member of a union stores it, in a step and on a
 * page, the one reading of the writes a caller replays, and which arm a raw command reaches.
 *
 * Run: `pnpm mutate packages/metakit/test/given-leaves.mutations.ts`
 */
const one = (
  name: string,
  file: string,
  find: string,
  replace: string,
  ...tests: ReadonlyArray<string>
) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests: tests.map(test => `packages/metakit/test/${test}.test.ts`),
})

export default [
  one(
    'a step takes a member that admits any value for one that says what it holds',
    'writeHoldsChoice.ts',
    '    return { any: declaresNothing(member),',
    '    return { any: false,',
    'page-union-choice',
  ),
  one(
    'a page takes a member that admits any value for one that says what it holds',
    'loweredChoice.ts',
    '      any: check === null,',
    '      any: false,',
    'page-union-choice',
  ),
  one(
    'a replayed write is read where it is compared and again where it is put',
    'observedOwn.ts',
    '  return own(value) as A',
    '  return value',
    'lowered-observed',
  ),
  one(
    'a client history gives a raw command to an arm no client may send',
    'historyRawArm.ts',
    "    arm => mode !== 'client' || isClientArm(arm),",
    '    () => true,',
    'history-member',
  ),
  one(
    'a value read by its Schema before any path was made asks readers nobody gave',
    'readBySchema.ts',
    '  withPlaceReaders()\n',
    '',
    'place-readers',
  ),
]
