/**
 * A mutation proving the item 67 law's every-depth residualize reader reaches
 * a shape the three fixed known parts do not (#869 M1):
 *   `pnpm mutate packages/metakit/test/item67-law-parts.mutations.ts`
 */
const tests = ['packages/metakit/test/item67-law.test.ts']

export default [
  {
    name: 'the every-depth reader draws outside the domain, where a known part leaving out an undeclared key reads as the whole value',
    edits: [
      {
        file: './support/holdLaw.ts',
        find: '  if (!domainOf(schema)(env)) return declined',
        replace: '  if (false) return declined',
      },
    ],
    tests,
  },
]
