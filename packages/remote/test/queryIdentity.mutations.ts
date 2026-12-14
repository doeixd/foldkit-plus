/**
 * `queryIdentity`'s encoding, broken in turn:
 * `pnpm mutate packages/remote/test/queryIdentity.mutations.ts`
 */
const file = '../src/queryIdentity.ts'
const tests = [
  'packages/remote/test/queryIdentity.test.ts',
  'packages/remote/test/reviewClient.test.ts',
]
const edit = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit(
    '-0 is written as 0',
    "Object.is(value, -0)\n        ? '-0'",
    "Object.is(value, -0)\n        ? '0'",
  ),
  edit('NaN and the infinities are written as null', ': String(value)', ": 'null'"),
  edit('a bigint is written as the bare number', '`${value}n`', '`${value}`'),
  edit(
    'an undefined element is written as null',
    "case 'undefined':\n      return 'undefined'",
    "case 'undefined':\n      return 'null'",
  ),
  edit(
    'a function in a query input is written, not refused',
    "strict ? refuse('a function') : 'undefined'",
    "'undefined'",
  ),
  edit(
    'a symbol in a query input is written, not refused',
    "strict ? refuse('a symbol') : 'undefined'",
    "'undefined'",
  ),
  edit(
    'a cycle is not detected',
    'if (ancestors.has(value)) return refuse',
    'if (false) return refuse',
  ),
  {
    name: 'a shared value is called a cycle',
    edits: [{ file, find: '  ancestors.delete(value)\n', replace: '', all: true }],
    tests,
  },
  edit(
    'a non-plain object in a query input is written as its keys',
    '  if (strict) {\n    const prototype: unknown = Object.getPrototypeOf(value)',
    '  if (false) {\n    const prototype: unknown = Object.getPrototypeOf(value)',
  ),
  edit('keys are not sorted', 'Object.keys(value).sort()', 'Object.keys(value)'),
  edit('an undefined-valued key is kept', 'if (field !== undefined)', 'if (true)'),
]
