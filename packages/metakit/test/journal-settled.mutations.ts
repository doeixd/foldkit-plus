/** What is never marked as unable to change: `pnpm mutate packages/metakit/test/journal-settled.mutations.ts`. */
const tests = ['packages/metakit/test/journal-settled.test.ts']

const each = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests,
})

const kinds = {
  'a date': 'Date',
  'a set': 'Set',
  'a map': 'Map',
  'a URL': 'URL',
  bytes: 'Uint8Array',
}

export default [
  ...Object.entries(kinds).map(([kind, type]) =>
    each(
      `${kind} is marked as unable to change`,
      'stateCopyMarks',
      'value !== null && made.has(value))',
      `value !== null && (made.has(value) || value instanceof ${type}))`,
    ),
  ),
  each(
    'any value a copy made is marked',
    'stateCopyMarks',
    'value !== null && made.has(value))',
    'value !== null && ours.has(value))',
  ),
  each(
    'a value its caller froze is marked',
    'stateCopyMarks',
    'value !== null && made.has(value))',
    'value !== null && (made.has(value) || Object.isFrozen(value)))',
  ),
  each(
    'an Option is marked whatever it holds',
    'stateCopyForms',
    'keep(someOf(part), settled(part), state)',
    'keep(someOf(part), (void settled, true), state)',
  ),
]
