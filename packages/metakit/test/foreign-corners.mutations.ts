const change = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/abstract/rowOf.ts', find, replace }],
  tests: ['packages/metakit/test/foreign-corners.test.ts'],
})
export default [
  change(
    'use increasing endpoints for the descending argument',
    "if (dir === 'down')",
    'if (false)',
  ),
  change(
    'reuse the low corner for the second argument check',
    '        hiArgs,',
    '        loArgs,',
  ),
  change(
    'run the first corner before checking the final argument',
    'whenAdmitted(lo =>\n      applyForeign(',
    'whenAdmitted(lo =>\n      lo() && applyForeign(',
  ),
  change(
    'omit the totality condition for a non-point box',
    'if (intervals.some(iv => iv.lo !== iv.hi) && !isTotal) return false',
    'if (false) return false',
  ),
  change(
    'reject point evidence for every partial operation',
    'if (intervals.some(iv => iv.lo !== iv.hi) && !isTotal) return false',
    'if (!isTotal) return false',
  ),
]
