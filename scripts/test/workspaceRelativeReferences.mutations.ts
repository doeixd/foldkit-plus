/** The source-only reference used to leave imported test files outside both projects. */
const file = '../workspace-relative-references.mjs'
const tests = ['scripts/test/workspaceRelativeReferences.test.ts']

export default [
  {
    name: 'a reference to the library directory suffices without its actual files',
    edits: [
      {
        file,
        find: 'projectOf(ts.resolveProjectReferencePath(ref)).files.has(canonical(target))',
        replace: 'canonical(dirname(ts.resolveProjectReferencePath(ref))) === other',
      },
    ],
    tests,
  },
  {
    name: 'a relative type import is not checked',
    edits: [
      {
        file,
        find: "if (!specifier.startsWith('.')) return []",
        replace: "if (!specifier.startsWith('.') || source.startsWith('import type')) return []",
      },
    ],
    tests,
  },
]
