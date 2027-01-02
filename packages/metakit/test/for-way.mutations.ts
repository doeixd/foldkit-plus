/**
 * `For` over a tuple that may be missing, answered wrong in turn:
 * `pnpm mutate packages/metakit/test/for-way.mutations.ts`.
 */
const tests = ['packages/metakit/test/for-way.test.ts']

export default [
  {
    name: 'For asks only whether the tuple itself may be null',
    edits: [
      {
        file: '../src/readsNone.ts',
        find: 'wayMayMiss(ast, (isPath(path) ? pathNode(path) : path).segments.slice(at.length))',
        replace: 'false && wayMayMiss(ast, at)',
      },
    ],
    tests,
  },
  {
    name: 'For asks only of the way to the tuple',
    edits: [{ file: '../src/readsNone.ts', find: 'mayHold(held).noValue ||', replace: '' }],
    tests,
  },
  {
    name: 'For.fields takes a struct that may be missing',
    edits: [
      {
        file: '../src/ops/forSource.ts',
        find: 'if (mayReadNone(path, rawAst)) {',
        replace: 'if (false) {',
      },
    ],
    tests,
  },
]
