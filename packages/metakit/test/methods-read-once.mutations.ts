/** Mutations for reading a value once in what a published function gives back, killed by `methods-read-once.test.ts`. */
const tests = ['packages/metakit/test/methods-read-once.test.ts']
const once = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})

export default [
  once(
    'a structured key’s encode: write the text of a second reading',
    'keyRow.ts',
    '  return admits(key) ? keyText(key) : undefined',
    '  return admits(key) ? keyText(value) : undefined',
  ),
  once(
    'Intent.message: hand on the input the caller gave, not the one checked',
    'can.ts',
    "return Message.make({ input }) as { readonly _tag: Arm['name']; readonly input: typeof input }",
    "return { ...Message.make({ input }), input } as { readonly _tag: Arm['name']; readonly input: typeof input }",
  ),
]
