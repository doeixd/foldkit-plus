/**
 * The one reading of a script's arguments (`scripts/flags.mjs`):
 * `pnpm mutate scripts/test/flags.mutations.ts`.
 */
const file = '../flags.mjs'
const tests = ['scripts/test/flags.test.ts']
const edit = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit(
    'an unknown flag is dropped',
    'return { problem: `there is no flag ${flag}; there is ${known}` }',
    'continue',
  ),
  edit('a flag is looked for on every object', 'Object.hasOwn(kinds, name)', 'name in kinds'),
  edit('one dash is as good as two', "!flag.startsWith('--') || ", ''),
  edit('a value left out is undefined', 'value === undefined || ', ''),
  edit('an empty value is a value', "value === '' || ", ''),
  edit('the next flag is the value', "(at === -1 && value.startsWith('--'))", 'false'),
  edit(
    'a value after = is held to the same',
    "(at === -1 && value.startsWith('--'))",
    "value.startsWith('--')",
  ),
  edit('a value for a switch is dropped', 'if (at !== -1) return', 'if (false) return'),
  edit('the last of two values wins', 'else if (Object.hasOwn(flags, name))', 'else if (false)'),
  edit('the last of a repeated flag wins', '[...(flags[name] ?? []), value]', '[value]'),
  edit('an empty name is a name', "if (arg === '')", 'if (false)'),
  edit('a value is a name too', 'args[++i]', 'args[i + 1]'),
]
