const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/' + file + '.ts', find, replace }],
  tests: ['packages/metakit/test/kept-host-keys.test.ts'],
})
export default [
  mutation(
    'a host list admits two entries for one index slot',
    'keptMap',
    'if (keys.has(key))',
    'if (false)',
  ),
  mutation(
    'a replacement mistakes its own NaN key for a duplicate',
    'keyedTable',
    '!sameValueZero(next, key) && ordOf(table, next)',
    'next !== key && ordOf(table, next)',
  ),
  mutation(
    'bucket lookup misses NaN',
    'keyedIndex',
    'sameValueZero(keys[at], key)',
    'keys[at] === key',
  ),
  mutation(
    'composition fails to cancel NaN',
    'keptDelta',
    'sameValueZero(prev.key, next.key)',
    'prev.key === next.key',
  ),
  mutation(
    'distinct reads host identity as its projection',
    'keptDistinct',
    'const raw = evalRowTerm(spec.project, row, outerEnv)',
    'const raw = row',
  ),
  mutation(
    'tied rows conflate null and undefined',
    'keptMap',
    'if (ra === 0) return a === null ? -1 : 1',
    'if (ra === 0) return 0',
  ),
  mutation(
    'text normalization merges distinct row identities',
    'keptMap',
    ' || byCodePoint(a, b)',
    '',
  ),
  mutation(
    'the raw key overrides well-formed ordering',
    'keptMap',
    'byCodePoint(wellFormed(a), wellFormed(b)) || ',
    '',
  ),
  mutation(
    'signed zeroes compare differently',
    'keyedIndex',
    'a === b || same(a, b)',
    'same(a, b)',
  ),
]
