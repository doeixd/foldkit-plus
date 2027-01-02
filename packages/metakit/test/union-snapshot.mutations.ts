const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/' + file + '.ts', find, replace }],
  tests: ['packages/metakit/test/union-snapshot.test.ts'],
})

export default [
  mutation(
    'a hole counts as a complete snapshot',
    'arrayLayout',
    'layout.end === layout.length && layout.extra === undefined',
    'layout.extra === undefined',
  ),
  mutation(
    'list admission uses the reported length',
    'valueAdmits',
    'const { length } = list',
    'const { length } = value',
  ),
  mutation(
    'a list length rule asks the proxy again',
    'valueAdmits',
    'obeys(rule, list)',
    'obeys(rule, value)',
  ),
  mutation(
    'list admission looks up the position by property access',
    'valueAdmits',
    'shape === undefined ? value[index] : shape.descriptor(value, index)?.value',
    'value[index]',
  ),
  mutation(
    'list ranking asks for the length again',
    'placeChoice',
    'const length = list ? denseLayout(value, shape)?.length : items.length',
    'const length = items.length',
  ),
  mutation(
    'list ranking reads a position through property access',
    'placeChoice',
    'const item = shape.descriptor(items, index)?.value',
    'const item = items[index]',
  ),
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
