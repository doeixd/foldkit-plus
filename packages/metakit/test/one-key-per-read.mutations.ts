const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests: ['packages/metakit/test/one-key-per-read.test.ts'],
})

export default [
  mutation(
    'every declared read of a place has one key',
    '../src/abstract/fields.ts',
    'return same\n    ? Node.Path(',
    'return same || !same\n    ? Node.Path(',
  ),
  mutation(
    'an Option in an Option is thought to open once',
    '../src/logicalSchema.ts',
    'absence.isOption ? !absence.isNestedOption :',
    'absence.isOption ? true :',
  ),
  mutation(
    'a read is keyed by its forms',
    '../src/abstract/fields.ts',
    'Node.termKey(Node.mapPaths(node, path => oneRead(fields, path)))',
    'Node.termKey(node)',
  ),
  mutation(
    'a term is registered by its forms',
    '../src/abstract/state.ts',
    'this.register(this.factKey(node), isInt)',
    'this.register(Node.termKey(node), isInt)',
  ),
]
