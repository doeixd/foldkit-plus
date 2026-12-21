/**
 * `typecheck:fast`: `pnpm mutate scripts/test/typecheckFast.mutations.ts`.
 */
const file = '../typecheck-fast.mjs'
const tests = ['scripts/test/typecheckFast.test.ts']

export default [
  {
    name: 'a project maps only what it references itself',
    edits: [{ file, find: 'for (const dir of dirs) {', replace: 'for (const dir of [start]) {' }],
    tests,
  },
  {
    name: 'a reference’s mapping replaces the project’s own',
    edits: [{ file, find: 'paths[name] ??= targets', replace: 'paths[name] = targets' }],
    tests,
  },
  {
    name: 'a mapping stays relative to the project that wrote it',
    edits: [{ file, find: 'relative(start, join(dir, target))', replace: 'target' }],
    tests,
  },
]
