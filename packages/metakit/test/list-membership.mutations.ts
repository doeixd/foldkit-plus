const change = (name: string, file: string, find: string, replace = '') => ({
  name,
  edits: [{ file: '../src/' + file + '.ts', find, replace }],
  tests: ['packages/metakit/test/list-membership.test.ts'],
})

export default [
  change(
    'equality compares a page table by object shape',
    'nodeText',
    'canonicalSetFrom(value) : (tableRows(value) ?? value)',
    'canonicalSetFrom(value) : value',
  ),
  change(
    'reference membership checks only arrays',
    'ops/eq',
    'if (!isList(haystack))',
    'if (!Array.isArray(haystack))',
  ),
  change(
    'lowered membership checks only arrays',
    'loweredOps',
    'if (!isList(haystack))',
    'if (!isArray(haystack))',
  ),
  change(
    'membership forgets a null beside a miss',
    'loweredTable',
    'if (match === null) answer = match',
  ),
  change(
    'an earlier match skips screening later candidates',
    'loweredOps',
    "screenEquality('eq.in', [haystack], sets)",
  ),
  change(
    'an empty partial table is treated as empty',
    'loweredOps',
    "if (isPart(candidates)) throw new Refusal('unsupported', 'eq.among', PARTIAL_LIST)",
  ),
]
