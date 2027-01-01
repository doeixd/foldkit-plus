const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests: ['packages/metakit/test/terminal-read.test.ts'],
})
export default [
  edit(
    'the term key erases the terminal choice',
    '../src/nodeKey.ts',
    "`${JSON.stringify(forms)}${forms.terminal === 'declared' && Option.isSome(ast) ? readOf(ast.value) : ''}`",
    'JSON.stringify(forms.positions)',
  ),
  edit(
    'the logical suffix inherits an unproved storage Schema',
    '../src/path.ts',
    'resultOf(forms, declared)',
    'declared',
  ),
  edit(
    'a declared suffix becomes logical on placement',
    '../src/readFormsJoin.ts',
    'terminal: inner.terminal',
    "terminal: 'logical'",
  ),
  edit(
    'a forged terminal is accepted',
    '../src/readPlanTaken.ts',
    "terminal !== 'logical' && terminal !== 'declared'",
    'false',
  ),
]
