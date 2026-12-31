const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/' + file + '.ts', find, replace }],
  tests: ['packages/metakit/test/union-snapshot.test.ts'],
})

export default [
  mutation(
    'admission asks for record fields by property access',
    'valueAdmits',
    'if (shape !== undefined) {',
    'if (false) {',
  ),
  mutation(
    'ranking an admitted record asks for the field again by property access',
    'placeChoice',
    'shape.descriptor(value, name)?.value',
    'Reflect.get(value, name)',
  ),
  mutation(
    'admission forgets the descriptor snapshot under Some',
    'valueAdmits',
    'admits(check.value, option.held, shape)',
    'admits(check.value, option.held)',
  ),
]
