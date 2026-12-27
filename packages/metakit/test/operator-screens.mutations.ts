/**
 * Mutations of what an operator says it refuses of an operand, and of an operator that refuses more than it says.
 *   `pnpm mutate packages/metakit/test/operator-screens.mutations.ts`
 */
const tests = ['packages/metakit/test/operator-screens.test.ts']

export default [
  {
    name: 'a text operator does not say it refuses a NUL',
    edits: [
      {
        file: '../src/ops/str.ts',
        find: "  id: 'str.trim',\n  returns: 'text',\n  nulls: 'strict',\n  givesNull: 'ifAnyOperand',\n  screens: screensNul,",
        replace:
          "  id: 'str.trim',\n  returns: 'text',\n  nulls: 'strict',\n  givesNull: 'ifAnyOperand',\n  screens: { nul: false, nan: false },",
      },
    ],
    tests,
  },
  {
    name: 'a membership does not say it refuses a NaN',
    edits: [
      {
        file: '../src/ops/eq.ts',
        find: "  id: 'eq.in',\n  returns: 'boolean',\n  nulls: 'own',\n  givesNull: 'never',\n  screens: screensBoth,",
        replace:
          "  id: 'eq.in',\n  returns: 'boolean',\n  nulls: 'own',\n  givesNull: 'never',\n  screens: { nul: true, nan: false },",
      },
    ],
    tests,
  },
  {
    name: 'a list operator whose null rule is its own refuses no NaN it says it does',
    edits: [
      {
        file: '../src/ops/arrIndex.ts',
        find: '  if (bad !== undefined) return bad',
        replace: '  if (bad !== undefined && !Number.isNaN(index)) return bad',
      },
    ],
    tests,
  },
  {
    name: 'an operator that refuses neither says it refuses both',
    edits: [
      {
        file: '../src/ops/coreOp.ts',
        find: 'screensNone: Screens = { nul: false, nan: false }',
        replace: 'screensNone: Screens = { nul: true, nan: true }',
      },
    ],
    tests,
  },
  {
    name: 'the checker asks no comparison for a NaN',
    edits: [{ file: '../src/abstract/values.ts', find: "  'ord.lt',\n", replace: '' }],
    tests,
  },
]
