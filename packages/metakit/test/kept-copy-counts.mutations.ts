const tests = ['packages/metakit/test/kept-copy-counts.test.ts']
const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})
export default [
  mutation(
    'a caller can omit rows by overriding map',
    'keptFolds.ts',
    'filled(rows.length, i => enter(rows[i]!))',
    'rows.map(row => enter(row))',
  ),
  mutation(
    'copy twice',
    'keptIngress.ts',
    'const copy = copyRow(row)',
    'copyRow(row)\n    const copy = copyRow(row)',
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
    'a tuple rebuilds its position guides for each row',
    'stateCopyForms.ts',
    'positions[min(at, prefix)] ??= read(at, length)',
    'read(at, length)',
  ),
  mutation(
    'a union’s reading is made at each record',
    'stateCopyFields.ts',
    'fieldsAt = /* @__PURE__ */ memoized(',
    'fieldsAt = ((derive) => derive)(',
  ),
  mutation(
    'what a place’s declaration holds is gathered at each value',
    'stateCopyForms.ts',
    'memoized((nodes: Nodes) => gathered(declarationsOf(nodes), read))',
    '(nodes: Nodes) => gathered(declarationsOf(nodes), read)',
  ),
]
