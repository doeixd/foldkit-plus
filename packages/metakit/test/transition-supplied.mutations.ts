/** Mutations for `transition-supplied.test.ts`: `pnpm mutate packages/metakit/test/transition-supplied.mutations.ts`. */
const one = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/transitionSupplied.ts', find, replace }],
  tests: ['packages/metakit/test/transition-supplied.test.ts'],
})

export default [
  {
    name: 'Temporal.narrow asks for the Schema of the input',
    edits: [
      {
        file: '../src/temporalInputs.ts',
        find: 'accepts.input.length === 0',
        replace: 'Option.isNone(arm.inputSchema)',
      },
    ],
    tests: ['packages/metakit/test/transition-supplied.test.ts'],
  },
  {
    name: 'Temporal.narrow asks for the Schema',
    edits: [
      {
        file: '../src/temporalInputs.ts',
        find: '!declaresSupplied(arm)',
        replace: 'Option.isNone(arm.suppliedSchema)',
      },
    ],
    tests: ['packages/metakit/test/transition-supplied.test.ts'],
  },
  one(
    'only a struct counts',
    '!asksNothing(check)',
    "check._tag === 'Struct' && !asksNothing(check)",
  ),
  one('an empty struct counts', ' && check.fields.length === 0', ' && false'),
  one('a struct never counts', ' && check.fields.length === 0', ''),
  one(
    'the Schema is asked and not what the definition recorded',
    'ownTransition(transition).accepts.supplied.some(',
    'ownTransition(transition).suppliedSchema._tag === "Some" && transition.accepts.supplied.some(',
  ),
]
