/**
 * Why a history that passed is not one to store:
 * `pnpm mutate packages/metakit/test/history-unstorable.mutations.ts`.
 */
const tests = ['packages/metakit/test/history-unstorable.test.ts']

const each = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests,
})

export default [
  each(
    'a history no text can hold is said not to have passed',
    'historyVerified',
    "({ _tag: 'Unstorable', refusal })",
    "(void refusal, { _tag: 'NotPassed' })",
  ),
  each(
    'the text of a verification leaves the reason out',
    'historyPretty',
    'Unstorable: ({ refusal }) => [`  Not one to store: ${refusal.message}`]',
    'Unstorable: () => []',
  ),
  each(
    'what a state holds under a symbol is dropped',
    'historyReplay',
    'for (const key of symbolKeysOf(value)) {',
    'for (const key of symbolKeysOf(value).slice(0, 0)) {',
  ),
]
