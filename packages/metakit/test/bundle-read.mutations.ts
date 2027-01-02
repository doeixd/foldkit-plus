const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/' + file + '.ts', find, replace }],
  tests: ['packages/metakit/test/bundle-read.test.ts'],
})
export default [
  mutation(
    'a bundle ships without checking its reads',
    'bundle',
    '    yield* checkReads(bundle.nodes, rootsOf(bundle), root)',
    '',
  ),
  mutation(
    'the slot checks only an Option outside a union',
    'bundleSlots',
    'absenceOf(at.value).forms.none',
    'Option.isSome(optionInner(at.value))',
  ),
]
