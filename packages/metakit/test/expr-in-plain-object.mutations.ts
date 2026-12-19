/**
 * Mutations for the literal-holding-an-expression message:
 * `pnpm mutate packages/metakit/test/expr-in-plain-object.mutations.ts`
 */
const tests = ['packages/metakit/test/expr-in-plain-object.test.ts']

export default [
  {
    name: 'literal skips the expression check',
    edits: [
      {
        file: '../src/ops/core.ts',
        find: '    if (outside === 2) {',
        replace: '    if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'the domain walk does not report an expression below the top',
    edits: [
      {
        file: '../src/ops/core.ts',
        find: '    if (here === 2) return 2',
        replace: '    if (here === 2) return 1',
      },
    ],
    tests,
  },
  {
    name: 'the domain walk takes every object for an expression',
    edits: [
      {
        file: '../src/ops/core.ts',
        find: '  if (isExpr(value)) return 2',
        replace: '  return 2',
      },
    ],
    tests,
  },
]
