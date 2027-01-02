const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests: ['packages/metakit/test/makers-alone.test.ts'],
})
export default [
  edit(
    'a value read by a Schema waits for another call to bring its readers',
    '../src/readBySchema.ts',
    '  withPlaceReaders()\n',
    '',
  ),
]
