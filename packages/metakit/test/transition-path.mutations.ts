/**
 * `Transition.make` refuses a read outside the step's environment, found by
 * one read-only walk of the term (`outsideRoots`).
 * `pnpm mutate packages/metakit/test/transition-path.mutations.ts`
 */
const tests = ['packages/metakit/test/transition-path.test.ts']

export default [
  {
    name: 'a read outside the roots is let through',
    edits: [
      {
        file: '../src/nodeReads.ts',
        find: 'root !== undefined && !roots.includes(root)',
        replace: 'root !== undefined && false',
      },
    ],
    tests,
  },
  {
    name: 'the walk stops at a fold, missing a read in its body',
    edits: [
      {
        file: '../src/nodeReads.ts',
        find: '          first(rowsBody(rows), part => visit(part, [...scope, rows.binder])),',
        replace: '          Option.none(),',
      },
    ],
    tests,
  },
]
