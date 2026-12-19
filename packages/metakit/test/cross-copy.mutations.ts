/**
 * Mutation specification for the cross-copy test: a term built by one copy of the package is
 * answered by another.
 */
const tests = ['packages/metakit/test/cross-copy.test.ts']

export default [
  {
    name: 'cross-copy: the Expr brand is a symbol local to each copy',
    edits: [
      {
        file: '../src/path.ts',
        find: "export const ExprTypeId: unique symbol = Symbol.for('metakit/Expr')",
        replace: "export const ExprTypeId: unique symbol = Symbol('metakit/Expr')",
      },
    ],
    tests,
  },
  {
    name: 'cross-copy: the Path brand is a symbol local to each copy',
    edits: [
      {
        file: '../src/path.ts',
        find: "export const PathTypeId: unique symbol = Symbol.for('metakit/Path')",
        replace: "export const PathTypeId: unique symbol = Symbol('metakit/Path')",
      },
    ],
    tests,
  },
]
