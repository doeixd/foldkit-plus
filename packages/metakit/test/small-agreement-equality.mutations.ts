/**
 * `pnpm mutate packages/metakit/test/small-agreement-equality.mutations.ts`:
 * the laws that hold today are killed by a change that breaks them (the red
 * ones are held by their known entries, which fail the run when one stops
 * reproducing).
 */
const tests = ['packages/metakit/test/small-agreement-equality.test.ts']

export default [
  {
    name: 'equality laws: stored equality that calls any two stored values the same is caught',
    edits: [
      {
        file: '../src/storedSame.ts',
        find: 'if (Object.is(x, y)) return true',
        replace: 'return true',
      },
    ],
    tests,
  },
  {
    name: 'equality laws: rec.get that stops reading a whole record field as its part is caught',
    edits: [
      {
        file: '../src/ops/recGet.ts',
        find: '    return readHeld(raw)',
        replace: '    return raw',
      },
    ],
    tests,
  },
]
