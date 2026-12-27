/** `pnpm mutate packages/metakit/test/literal-once.mutations.ts`. */
const change = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/literalValue.ts', find, replace }],
  tests: ['packages/metakit/test/literal-once.test.ts'],
})

export default [
  change('a copy is not remembered as fixed', '    made.add(out) //', '    //'),
  change(
    'a frozen list passes as fixed',
    'outside === undefined && made.has(value)',
    'outside === undefined && isFrozen(value)',
  ),
  change('a list with a changed part is held as given', 'still &&= part === read!.value', ''),
]
