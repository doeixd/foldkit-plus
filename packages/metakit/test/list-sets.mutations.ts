const change = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/ops/' + file + '.ts', find, replace }],
  tests: ['packages/metakit/test/list-sets.test.ts'],
})
export default [
  change(
    'the left operand omits tables',
    'set',
    'const left = listRows(rawA)',
    'const left = Array.isArray(rawA) ? rawA : undefined',
  ),
  change(
    'the right operand omits tables',
    'set',
    'const right = listRows(rawB)',
    'const right = Array.isArray(rawB) ? rawB : undefined',
  ),
  change(
    'include and exclude require arrays',
    'arrOps',
    'const list = listRows(source)',
    'const list = Array.isArray(source) ? source : undefined',
  ),
  change(
    'a no-op exclusion loses the index',
    'arrOps',
    'return found ? seen : normalized ? source : seen',
    'return found ? seen : normalized ? list : seen',
  ),
  change(
    'a non-finite member is ignored by inclusion',
    'arrOps',
    'if (screened !== undefined) return screened\n      if (source === null) return null',
    'if (screened !== undefined) return source\n      if (source === null) return null',
  ),
]
