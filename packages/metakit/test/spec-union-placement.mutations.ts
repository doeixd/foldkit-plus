const edit = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: './spec/held.ts', find, replace }],
  tests: ['packages/metakit/test/spec-union-placement.test.ts'],
})

export default [
  edit(
    'read only the first member when keys span members',
    'complete === undefined ? structs : [struct]',
    '[struct]',
  ),
  edit('discard keys outside the largest member', 'records.length > 1 &&', 'false &&'),
  edit('keep excess keys from the source', 'stored: visibleStorage(value, read)', 'stored: value'),
  edit('lose the source projection under a list', 'part(each, read[index])', 'each'),
  edit(
    'restore excess keys inside a Some',
    'original.value === origin.stored ? original',
    'true ? original',
  ),
]
