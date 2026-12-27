/** `pnpm mutate packages/metakit/test/secret-one-sided.mutations.ts`. */
const each = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests: ['packages/metakit/test/secret-one-sided.test.ts'],
})

export default [
  each(
    'an answer without a secret’s content agrees with a record that holds it',
    'journalSame',
    'if (isStandIn(b)) return HERE',
    'if (isStandIn(b)) return undefined',
  ),
  each(
    'a record without a secret’s content is not told of',
    'journalSame',
    '    secrets.withheld()\n',
    '',
  ),
  each(
    'what a record leaves out of what was emitted is not told of',
    'historyVerify',
    'compareEmitted(expected.value, actual, withhold, placeOfEntry())',
    'compareEmitted(expected.value, actual, () => {}, placeOfEntry())',
  ),
  each(
    'what a record leaves out of a state is not told of',
    'historyVerify',
    'compareStates(expectedNext, act.next.value, stateAst, withhold)',
    'compareStates(expectedNext, act.next.value, stateAst, () => {})',
  ),
]
