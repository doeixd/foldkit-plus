/**
 * An overwrite waits for the server's answer about the entry, broken in turn:
 * `pnpm mutate packages/cms-drizzle/test/editorSettling.mutations.ts`.
 */
const file = '../../cms/src/editor.ts'
const tests = ['packages/cms-drizzle/test/editor.test.ts']

export default [
  {
    name: 'an overwrite does not wait for the entry it writes over',
    edits: [
      {
        file,
        find: "editor().settling === 'overwrite' &&\n            answered(root, 'entry')",
        replace: "editor().settling === 'overwrite'",
      },
    ],
    tests,
  },
  {
    name: 'a draft known to be none is not asked for again',
    edits: [
      {
        file,
        find: 'data.plan(root, projection).length === 0',
        replace: 'true',
      },
    ],
    tests,
  },
]
