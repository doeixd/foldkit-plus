/**
 * Mutations for text a compiled step reads (row 296 step 2, #904):
 *   `pnpm mutate packages/metakit/test/compiled-text-domain.mutations.ts`
 */
const find = "  if (typeof value === 'string') return wellFormed(value)\n  return isSet(value) ?"
const tests = ['packages/metakit/test/compiled-text-domain.test.ts']

export default [
  {
    name: 'a compiled read gives text as it is stored',
    edits: [{ file: '../src/loweredBase.ts', find, replace: '  return isSet(value) ?' }],
    tests,
  },
  {
    name: 'a checked transition assumes every path ends in a scalar',
    edits: [
      {
        file: '../src/compileSets.ts',
        find: "scalar ? use(scope.unit, 'read') : termReader(scope)",
        replace: "use(scope.unit, 'read')",
      },
    ],
    tests,
  },
  {
    name: 'a compiled collision is attributed to a write instead of its read',
    edits: [
      {
        file: '../src/loweredBase.ts',
        find: "throw new Refusal('unsupported', 'path', detail)",
        replace: "throw new Refusal('unsupported', 'write', detail)",
      },
    ],
    tests,
  },
]
