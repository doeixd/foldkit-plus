const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/' + file + '.ts', find, replace }],
  tests: ['packages/metakit/test/union-supplied.test.ts'],
})

export default [
  mutation(
    'the admitting member alone decides the read',
    'placeChoice',
    '!tagged && first.how.as === LOSES',
    'false',
  ),
  mutation(
    'a tagged record borrows fields from the excluded variant',
    'placeChoice',
    '!tagged && first.how.as === LOSES',
    'first.how.as === LOSES',
  ),
  mutation(
    'a scalar bypasses a required Option when the admitting member ignores it',
    'unionProjection',
    'part !== undefined && accepts !== undefined && !accepts(key, part.value, part.shape)',
    'false',
  ),
  mutation(
    'a literal is completed only from the admitting member',
    'literalWhole',
    'if (drops && other === undefined',
    'if (false && other === undefined',
  ),
  mutation(
    'a write discards all supplemental fields',
    'storeChoice',
    'if (added) {',
    'if (false) {',
  ),
  mutation(
    'the first partial declaration wins a bare and Option conflict',
    'unionProjection',
    'found = ref',
    'return ref',
  ),
  mutation(
    'an explicit null hides disagreeing admitting reads',
    'storeChoice',
    'if (some(readAs, read => !same(read, readAs[0]))) return refuseApart()',
    '',
  ),
  mutation(
    'converted fields override the admitting record',
    'storeChoice',
    'isPlainObject(original) ? original : readable[0]',
    'readable[0]',
  ),
  mutation(
    'a projection compares undeclared nested keys',
    'storeChoice',
    'intended = field.finish(intended)',
    'intended = intended',
  ),
]
