/**
 * The place an inner `Option` a path read would become a literal, which opens it:
 *   `pnpm mutate packages/metakit/test/residual-nested-option.mutations.ts`
 */
export default [
  {
    name: 'a read that gives an Option is written as a literal',
    edits: [
      {
        file: '../src/ops/residualize.ts',
        find: "literalOf(unheld(value, reads, 'literal'), path)",
        replace: "Node.Lit({ value: unheld(value, reads, 'literal') })",
      },
    ],
    tests: ['packages/metakit/test/residual-nested-option.test.ts'],
  },
]
