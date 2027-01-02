/**
 * Mutations proving that lowering chooses the root-only path only for flat
 * steps and that the general multi-owner path enforces every kept owner.
 *
 * Run: `pnpm mutate packages/metakit/test/lowered-root-owners.mutations.ts`
 */
const tests = ['packages/metakit/test/lowered-root-owners.test.ts']

export default [
  {
    name: 'lowering chooses the root-only path for a lifted step',
    edits: [
      {
        file: '../src/compileLower.ts',
        find: '  owners.length === 1 && owners[0]![1].length === 0 ? owners[0]![0] : undefined',
        replace: '  owners.length >= 1 ? owners[0]![0] : undefined',
      },
    ],
    tests,
  },
  {
    name: 'general written path drops the owner check refusal',
    edits: [
      {
        file: '../src/loweredWritten.ts',
        find: '    if (!checked.ok) return checked\n',
        replace: '    if (!checked.ok) continue\n',
      },
    ],
    tests,
  },
  {
    name: 'general written path skips carried owners past the root',
    edits: [
      {
        file: '../src/loweredWritten.ts',
        find: '  for (let each = 0; each < owners.length; each++) {\n    const check = owners[each]![0]',
        replace:
          '  for (let each = 0; each < (owners.length > 0 ? 1 : 0); each++) {\n    const check = owners[each]![0]',
      },
    ],
    tests,
  },
]
