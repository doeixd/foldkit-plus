/**
 * A literal `undefined` is refused (#722), broken in turn:
 * `pnpm mutate packages/metakit/test/undefined-literal.mutations.ts`.
 */
const tests = ['packages/metakit/test/undefined-literal.test.ts']

export default [
  {
    name: 'a literal undefined at the top passes',
    edits: [
      {
        file: '../src/literalValue.ts',
        find: "['string', 'number', 'boolean'].includes(typeof value)) return value",
        replace:
          "['string', 'number', 'boolean', 'undefined'].includes(typeof value)) return value",
      },
    ],
    tests,
  },
]
