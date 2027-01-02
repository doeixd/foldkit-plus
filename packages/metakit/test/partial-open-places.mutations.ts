/** What a partial reader leaves open or takes as whole, taken away in turn. */
const tests = ['packages/metakit/test/partial-open-places.test.ts']

const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})

export default [
  mutation(
    'a hole in a partial list is refused',
    'ops/partial.ts',
    'copy.missing ? Option.none() : ',
    '',
  ),
  mutation(
    'an instance a text member does not describe is left open',
    'ops/heldWhole.ts',
    'members.some(m => SchemaAST.isObjects(m) || SchemaAST.isArrays(m))',
    'members.length > 0 && !members.some(isOpaqueMember)',
  ),
]
