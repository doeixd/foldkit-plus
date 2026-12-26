const tests = ['packages/metakit/test/conformance-index-signatures.test.ts']
const mutation = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/conformanceEnumerate.ts', find, replace }],
  tests,
})

export default [
  mutation(
    'accept candidates that meet just one declaration',
    'if (!outside && !admitted(each.value)) return false',
    '',
  ),
  mutation(
    'filter outside cases too',
    '!outside && !admitted(each.value)',
    '!admitted(each.value)',
  ),
  mutation('use k alone when it is a shared key', 'ast.indexSignatures.length > 1 ||', ''),
  mutation('use k alone even when occupied', 'ast.propertySignatures.length > 0', 'false'),
  mutation(
    'never draw a key for the second template',
    'ast.indexSignatures.flatMap(({ parameter }) => {',
    'ast.indexSignatures.slice(0, 1).flatMap(({ parameter }) => {',
  ),
  mutation(
    'assign rather than define prototype-named fields',
    'put(record, props[at]!.name, choice.value)',
    'record[props[at]!.name] = choice.value',
  ),
]
