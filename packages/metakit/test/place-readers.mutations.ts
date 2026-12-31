/** Mutations for what reads a place by its Schema: `pnpm mutate packages/metakit/test/place-readers.mutations.ts` */
const tests = ['packages/metakit/test/place-readers.test.ts']
const change = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests,
})

export default [
  change(
    'the published maker of a plain path takes a Schema',
    'nodeEntry',
    'Option.isSome(node.ast) || ',
    '',
  ),
  change(
    'the published maker of a plain path takes the Schema of a root',
    'nodeEntry',
    ' || node.root !== undefined',
    '',
  ),
  change(
    'a path an application makes hands over no reader',
    'pathReadOf',
    '  const present = membersDroppingChecks(ast)\n  withPlaceReaders()\n',
    '  const present = membersDroppingChecks(ast)\n',
  ),
  change(
    'a decoder hands over no reader',
    'pathReadOf',
    '  if (Option.isSome(node.ast)) withPlaceReaders()\n',
    '',
  ),
  change(
    'a row that is passed on is stored as a term reads it',
    'ops/eval',
    'if (leaves !== undefined || given.some(isUnopened)) {',
    'if (leaves === undefined) given.forEach((value, i) => { given[i] = openedWhole(value) }); else {',
  ),
]
