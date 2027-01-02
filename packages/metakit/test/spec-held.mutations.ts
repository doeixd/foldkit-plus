const edit = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: './spec/held.ts', find, replace }],
  tests: ['packages/metakit/test/spec-held.test.ts'],
})

export default [
  edit('a path without a Schema repairs text alone', '? converted(value)', '? normalize(value)'),
  edit(
    'a self-copy retains declared negative zeros',
    'const value = given === 0 && !isOpen(place) ? 0 : given',
    'const value = given',
  ),
  edit(
    'a self-copy discards stored parts before repairing a number',
    'const stored = declaredOnly(ast, source, before)',
    'const stored = declaredOnly(ast, { value, form }, before)',
  ),
  edit(
    'a self-copy rebuilds an unchanged Some',
    'Object.is(part, value.value) ? value : Option.some(part)',
    'Option.some(part)',
  ),
]
