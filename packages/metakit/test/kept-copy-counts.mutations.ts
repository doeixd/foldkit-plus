const tests = ['packages/metakit/test/kept-copy-counts.test.ts']
const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})
export default [
  mutation(
    'copy twice',
    'keptIngress.ts',
    'const state = copying()',
    'copyUnder(ast, row, undefined, copying())\n    const state = copying()',
  ),
  mutation(
    'copy our own',
    'keptIngress.ts',
    '|| made.has(row)) return row',
    '|| made.has(row)) return { ...row }',
  ),
  mutation(
    'a struct’s names are read at each record',
    'stateCopyFields.ts',
    'namesOf = /* @__PURE__ */ memoized(',
    'namesOf = ((derive) => derive)(',
  ),
  mutation(
    'a union’s reading is made at each record',
    'stateCopyFields.ts',
    'fieldsOfSeveral = /* @__PURE__ */ memoized(',
    'fieldsOfSeveral = ((derive) => derive)(',
  ),
  mutation(
    'what a place’s declaration holds is gathered at each value',
    'stateCopyForms.ts',
    'memoized((nodes: Nodes) => gathered(declarationsOf(nodes), read))',
    '(nodes: Nodes) => gathered(declarationsOf(nodes), read)',
  ),
]
