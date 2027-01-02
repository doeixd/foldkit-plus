/**
 * What a schema's members are, mistaken in turn:
 * `pnpm mutate packages/entity/test/shape.mutations.ts`.
 */
export default [
  {
    name: 'a union inside another hides its members',
    edits: [
      {
        file: '../src/shape.ts',
        find: '.filter(member => !isNullish(member)).flatMap(present)',
        replace: '.filter(member => !isNullish(member))',
      },
    ],
    // Not path.test.ts: its fixture orders such a path as it loads, so no test of it would run.
    tests: ['packages/entity/test/shape.test.ts'],
  },
]
