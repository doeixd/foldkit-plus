const edit = (name: string, find: string, replace: string, file = './spec/held.ts') => ({
  name,
  edits: [{ file, find, replace }],
  tests: ['packages/metakit/test/spec-snapshot.test.ts'],
})
export default [
  edit(
    'read the prototype again',
    'const proto = observe(() => Object.getPrototypeOf(value))\n    if (observe(() => Array.isArray(value)))',
    'const proto = observe(() => Object.getPrototypeOf(value)); Object.getPrototypeOf(value)\n    if (observe(() => Array.isArray(value)))',
  ),
  edit(
    'read array length through the proxy',
    "Object.getOwnPropertyDescriptor(value, 'length')?.value",
    "Reflect.get(value, 'length')",
  ),
  edit(
    'forget the cause of a thrown read',
    'new CopyProblem(Option.some(cause))',
    'new CopyProblem(Option.some(undefined))',
  ),
  edit(
    'blame the container for a getter',
    'path.push(key)',
    "if (entry && 'value' in entry) path.push(key)",
  ),
  edit(
    'report every failed read at the root',
    'const at = copyPath(schema, path)',
    'const at = []',
  ),
  edit(
    'report the wrong root of a failed read',
    "return refuse({ _tag: 'Unreadable', stage, at, thrown: thrown.value })",
    "return refuse({ _tag: 'Unreadable', stage: 'State', at, thrown: thrown.value })",
    './spec/step.ts',
  ),
]
