const change = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/keptSum.ts', find, replace }],
  tests: ['packages/metakit/test/kept-sum-retraction.test.ts'],
})

export default [
  change(
    'sum forgets the replacement contribution when the same key leaves later',
    'next.numbers = setAuxAt(next.numbers, key, ord, value)',
    'next.numbers = setAuxAt(next.numbers, key, ord, 0)',
  ),
  change(
    'sum keeps rounding doubles after the last fractional contribution leaves',
    '--next.floatCount === 0',
    'next.floatCount === 0',
  ),
  change(
    'sum keeps fractional values in insertion order after a move',
    'next.numbers = moveAuxKey(next.numbers, key, sync.newOrd)',
    '',
  ),
  change(
    'sum keeps the refusal of a removed unsafe contribution',
    'next.unsafeRows = removeAuxKey(next.unsafeRows, key)',
    '',
  ),
]
