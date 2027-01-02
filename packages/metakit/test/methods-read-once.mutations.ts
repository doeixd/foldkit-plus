/** Mutations for reading a value once in what a published function gives back, killed by `methods-read-once.test.ts`. */
const tests = ['packages/metakit/test/methods-read-once.test.ts']
const once = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})

export default [
  once(
    'count reads the list again after building its argument',
    'ops/arr.ts',
    'test === undefined ? call(countOp, [list])',
    'test === undefined ? (termOf(list), call(countOp, [list]))',
  ),
  once(
    'has reads the list again after building its argument',
    'ops/arr.ts',
    'return call(hasOp, [list, value])',
    'return call(hasOp, [items, value])',
  ),
  once(
    'a structured key’s encode: write the text of a second reading',
    'keyRow.ts',
    '  return admits(key) ? keyText(key) : undefined',
    '  return admits(key) ? keyText(value) : undefined',
  ),
  once(
    'Intent.message: check one reading of the input and answer by a second',
    'can.ts',
    "return Message.make({ input }) as { readonly _tag: Arm['name']; readonly input: typeof input }",
    "Message.make({ input })\n      return Message.make({ input }) as { readonly _tag: Arm['name']; readonly input: typeof input }",
  ),
  once(
    'Prepared.step: ask the caller’s command which kind it is, and again where it is stepped',
    'historyRunner.ts',
    'const command = { ...given }',
    'const command = given',
  ),
]
