const edit = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: './spec/held.ts', find, replace }],
  tests: ['packages/metakit/test/spec-union-placement.test.ts'],
})

export default [
  edit(
    'read only keys declared in admitted members',
    'admitted.length > 0 ? admitted : placeUnder(shared, name)',
    'admitted',
  ),
  edit('discard keys outside the largest member', 'records.length > 0 &&', 'false &&'),
  edit(
    'require admission of every sibling to retain a key',
    '[...partial, ...records, best.value]',
    '[...records, best.value]',
  ),
  edit('carry keys through a change of variant', 'Option.isNone(tagOf(structs))', 'true'),
  edit('keep excess keys from the source', 'stored: visibleStorage(value, read)', 'stored: value'),
  edit('lose the source projection under a list', 'part(each, read[index])', 'each'),
  edit(
    'restore excess keys inside a Some',
    'original.value === origin.stored ? original',
    'true ? original',
  ),
]
