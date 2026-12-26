const tests = ['packages/metakit/test/kept-by-write.test.ts']
const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})
export default [
  edit(
    'an Option written again is a new one',
    'loweredHold.ts',
    'if (inner !== NothingStood && objectIs(inner, kept)) return before',
    '',
  ),
  edit(
    'a held set is not kept',
    'setHeld.ts',
    'sameStored(prev, next) ? prev : next',
    'false ? prev : next',
  ),
  edit(
    'a page writes the value the place holds',
    'loweredStep.ts',
    'if (owned && same((current as Record<string, unknown>)[last], value)) return state',
    '',
  ),
  edit(
    'an unchanged row is held anew',
    'writeHolds.ts',
    'return next ?? record\n',
    'return next ?? { ...record }\n',
  ),
]
