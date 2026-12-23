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
        find: "  isExpr(value)\n    ? 'must not hold an expression",
        replace: "  Math.random() > 1\n    ? 'must not hold an expression",
      },
    ],
    tests,
  },
  {
    name: 'the domain walk does not report an expression below the top',
    edits: [
      {
        file: '../src/literalValue.ts',
        find: 'const refuse = (why = outside?.(value)): never => {',
        replace:
          'const refuse = (why = walk.copies.get(value as object) === undefined ? outside?.({}) : outside?.(value)): never => {',
      },
    ],
    tests,
  },
  {
    name: 'the domain walk takes every object for an expression',
    edits: [
      {
        file: '../src/ops/core.ts',
        find: "  isExpr(value)\n    ? 'must not hold an expression",
        replace: "  typeof value === 'object'\n    ? 'must not hold an expression",
      },
    ],
    tests,
  },
]
