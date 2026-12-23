/** `pnpm mutate packages/metakit/test/history-identity.mutations.ts`. */
const tests = ['packages/metakit/test/history-identity.test.ts']

const each = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})

export default [
  each(
    'a hash on neither side is one that has not changed',
    'hashAnswer.ts',
    "Option.isNone(is) ? 'Unknown' : 'Changed'",
    "Option.isNone(is) ? 'Same' : 'Changed'",
  ),
  each(
    'a hash that came is not known',
    'hashAnswer.ts',
    "Option.isNone(is) ? 'Unknown' : 'Changed'",
    "'Unknown'",
  ),
  each(
    'a hash that is gone has not changed',
    'hashAnswer.ts',
    "Option.contains(is, was.value) ? 'Same'",
    "Option.isNone(is) || Option.contains(is, was.value) ? 'Same'",
  ),
  each(
    'a state Schema with no hash has not changed',
    'historyIdentity.ts',
    "compareHash(Option.some(pinned), state.running) === 'Same'",
    "Option.isNone(state.running) || compareHash(Option.some(pinned), state.running) === 'Same'",
  ),
  each(
    'an operation the history does not mention is not asked for',
    'historyIdentity.ts',
    'for (const operation of foreignNamesOf(arm)) operations.add(operation)',
    'void foreignNamesOf',
  ),
  each(
    'the words of a Schema’s author are in the answer',
    'schemaInterface.ts',
    'unidentified: found,',
    'unidentified: `${found} ${String(expected)}`,',
  ),
  each(
    'a Schema with no hash is said to have changed',
    'historyPretty.ts',
    'Option.isSome(running)',
    '(void running, true)',
  ),
]
