/**
 * Mutations of what says that a mutated file can run:
 * `pnpm mutate scripts/test/mutationNames.mutations.ts`.
 */
const change = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../mutation-names.mjs', find, replace }],
  tests: ['scripts/test/mutate.test.ts'],
})

export default [
  change('a bracket left open is not looked at', ' || opened(find) !== opened(replace)', ''),
  change(
    'a file that does not parse can run',
    'if (broken !== undefined) return new Set([broken])',
    '',
  ),
  change(
    'a type is held as the module runs',
    'if (isTypeAlone !== true) return true',
    'return true',
  ),
  change('a name is read where it is a member', 'return parent.expression === node', 'return true'),
  change(
    'an edit is blamed for what the file named before it',
    'return faults.filter(fault => !before.has(fault))',
    'return faults',
  ),
  change('a declaration taken out is not looked at', 'declares.test(find) ||', ''),
  change('a name said in a string is taken as held', "find.replace(strings, '')", 'find'),
  change('only the first edit of a file is made', 'edits.reduce(', 'edits.slice(0, 1).reduce('),
]
