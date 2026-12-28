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
    'const plain = plainCopy(ast, row)',
    'plainCopy(ast, row)\n    const plain = plainCopy(ast, row)',
  ),
  {
    name: 'copy our own',
    edits: [
      {
        file: '../src/plainCopy.ts',
        find: 'hands our answers back, is taken as it is.\n  if (made.has(value)) return value\n',
        replace: 'hands our answers back, is taken as it is.\n',
      },
      {
        file: '../src/plainCopy.ts',
        find: 'depth: number): object | undefined => {\n  if (made.has(value)) return value\n',
        replace: 'depth: number): object | undefined => {\n',
      },
    ],
    tests,
  },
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
