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
]
