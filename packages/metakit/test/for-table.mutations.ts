/**
 * Mutations of what `For.table` holds: a copy the caller cannot change, with
 * what is known by who it is kept.
 *   `pnpm mutate packages/metakit/test/for-table.mutations.ts`
 */
const tests = ['packages/metakit/test/for-table.test.ts']

export default [
  {
    name: 'a table copies its list and not its rows',
    edits: [
      {
        file: '../src/ops/forSource.ts',
        find: 'literalValue(values) as T',
        replace: 'Object.freeze([...values]) as unknown as T',
      },
    ],
    tests,
  },
  {
    name: 'a literal copies a part that cannot change',
    edits: [
      {
        file: '../src/literalValue.ts',
        find: 'outside === undefined && isFrozen(value)',
        replace: 'false && isFrozen(value)',
      },
    ],
    tests,
  },
  {
    name: 'a literal keeps a frozen part whose own parts can change',
    edits: [
      {
        file: '../src/literalValue.ts',
        find: 'still &&= part === read!.value',
        replace: 'void read',
      },
    ],
    tests,
  },
]
