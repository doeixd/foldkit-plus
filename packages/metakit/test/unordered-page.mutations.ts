const tests = ['packages/metakit/test/unordered-page.test.ts']

export default [
  ['loweredRows', 'elements', 'rows.find'],
  ['loweredRows', 'elements', 'rows.keep'],
  ['loweredRows', 'elements', 'rows.patch'],
  ['loweredOps', 'list', 'arr.append'],
  ['loweredStructured', 'list', 'arr.move'],
  ['loweredStructured', 'list', 'arr.with'],
].map(([module, source, id]) => ({
  name: `a page gives ${id} a set in insertion order`,
  edits: [
    {
      file: `../src/${module}.ts`,
      find: `requireOrder(${source}, '${id}')`,
      replace: '',
    },
  ],
  tests,
}))
