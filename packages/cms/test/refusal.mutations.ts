/**
 * The editor's reading of refusals, broken in turn:
 * `pnpm mutate packages/cms/test/refusal.mutations.ts`.
 */
const tests = ['packages/cms/test/editor.test.ts']
const editor = '../src/editor.ts'

export default [
  {
    name: 'a taken address is not shown on the address',
    edits: [
      { file: editor, find: 'if (Option.isNone(refusal)) return root', replace: 'return root' },
    ],
    tests,
  },
  {
    name: 'a refusal of any key lands on the address',
    edits: [
      {
        file: editor,
        find: 'content.roles.slug?.key !== key || editor.edits',
        replace: 'editor.edits',
      },
    ],
    tests,
  },
  {
    name: 'a refusal lands on an address edited since the publish',
    edits: [
      {
        file: editor,
        find: 'content.roles.slug?.key !== key || editor.edits !== editor.savedEdit',
        replace: 'content.roles.slug?.key !== key',
      },
    ],
    tests,
  },
  {
    name: 'a conflict is not its own status',
    edits: [
      {
        file: editor,
        find: 'if (Option.isSome(conflict(root))) return',
        replace: 'if (false) return',
      },
    ],
    tests,
  },
]
