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
        find: '    if (holdsExpr(value)) {',
        replace: '    if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'holdsExpr does not descend',
    edits: [
      {
        file: '../src/ops/core.ts',
        find: '  return Object.values(value).some(inner => holdsExpr(inner, seen))',
        replace: '  return false',
      },
    ],
    tests,
  },
  {
    name: 'holdsExpr takes every object for an expression',
    edits: [
      {
        file: '../src/ops/core.ts',
        find: '  if (isExpr(value)) return true',
        replace: '  return true',
      },
    ],
    tests,
  },
]
