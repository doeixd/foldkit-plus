const mutation = (name: string, replace: string) => ({
  name,
  edits: [
    {
      file: '../src/placeGuideRead.ts',
      find: '!admitsIndexed(test.keys, key, { [key]: value }, admits, shape)',
      replace,
    },
  ],
  tests: ['packages/metakit/test/union-indexed.test.ts'],
})

export default [
  mutation('a supplied key cannot borrow an index signature', 'true'),
  mutation('a supplied key bypasses the index signature’s value check', 'false'),
]
