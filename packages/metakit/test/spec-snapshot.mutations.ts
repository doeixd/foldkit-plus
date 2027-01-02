const edit = (name: string, find: string, replace: string, file = './spec/held.ts') => ({
  name,
  edits: [{ file, find, replace }],
  tests: ['packages/metakit/test/spec-snapshot.test.ts'],
})
export default [
  edit(
    'store an equal fresh copy even on a shared record write',
    'if (isSameStored(now, stored)) return Result.succeed(held)',
    '',
    './spec/step.ts',
  ),
  edit(
    'keep the original Some payload descriptor',
    'return Option.some(copyOf(payload.value))',
    'return captured',
  ),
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
    "if (!entry?.enumerable || !Object.hasOwn(entry, 'value')) return invalidAt(key)",
    "if (!entry?.enumerable || !Object.hasOwn(entry, 'value')) throw new CopyProblem(Option.none())",
  ),
  edit(
    'report every failed read at the root',
    'const at = copyPath(schema, path).at',
    'const at = []',
  ),
  edit(
    'report the wrong root of a failed read',
    "return refuse({ _tag: 'Unreadable', stage, at, thrown: thrown.value })",
    "return refuse({ _tag: 'Unreadable', stage: 'State', at, thrown: thrown.value })",
    './spec/step.ts',
  ),
  edit(
    'replace symbol field names with their display text',
    "const name = typeof key === 'number' ? String(key) : key",
    'const name = String(key)',
  ),
  edit(
    'order failed symbols by their descriptions',
    "return typeof a === 'string' && (typeof b === 'symbol' || a < b)",
    'return String(a) < String(b)',
    './spec/step.ts',
  ),
]
