/** A step that stops trusting what an earlier step checked reads every row again: the counts see it. */
const tests = ['packages/metakit/test/written-check-count.test.ts']

const one = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})

export default [
  one(
    'what passed under a Schema node is never remembered',
    'stepCheck.ts',
    '  passedUnder.set(node, made)\n',
    '',
  ),
  one(
    'no value a copy made is recorded as made',
    'copyWalk.ts',
    '  mark(out, deep)\n',
    '  mark(out, false)\n',
  ),
]
