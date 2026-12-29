const mutation = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/unopposed.ts', find, replace }],
  tests: ['packages/metakit/test/unopposed.test.ts'],
})

export default [
  mutation('renamed fields can share a choice', 'field.name === key.name', 'true'),
  mutation('an Option can use the choice of a scalar field', 'field.option === key.option', 'true'),
  mutation(
    'each guide independently scans the same row',
    'const known = choices.get(value)',
    'const known = undefined',
  ),
  mutation(
    'a row keeps its index across reordered alternatives',
    'sameLayout(known.cases, cases)',
    'true',
  ),
  mutation(
    'required and optional keys can share a choice',
    'field.optional === key.optional',
    'true',
  ),
  mutation(
    'an inherited field cannot invalidate an earlier choice',
    'if (holds(value, known.absent[i]!)) return -1',
    '',
  ),
]
