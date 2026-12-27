const tests = ['packages/metakit/test/plain-copy.test.ts']
const mutation = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/plainCopy.ts', find, replace }],
  tests,
})
export default [
  mutation(
    'a record property not enumerable is taken',
    'found.enumerable !== true)\n      return undefined\n    let part: unknown = found.value\n    if (!isScalar(part)) {\n      part = visit(fieldOf',
    'false)\n      return undefined\n    let part: unknown = found.value\n    if (!isScalar(part)) {\n      part = visit(fieldOf',
  ),
  mutation('a list’s key of its own is dropped', ' || layout.extra !== undefined', ''),
  mutation('a class place is copied as a record', ' || declarationsOf(nodes).length !== 0', ''),
  mutation(
    'a value of another prototype is read as a record',
    '(proto !== objectProto && proto !== null) || ',
    '',
  ),
  mutation('no depth is too deep', 'depth === DEEP ||', 'depth === -1 ||'),
  mutation(
    'a declared field held by inheritance is taken',
    'return unownedAt(nodes, out) === undefined ? frozen(out) : undefined',
    'return frozen(out)',
  ),
  mutation(
    'a list is not frozen',
    '  return frozen(out)\n}\n\nconst recordCopy',
    '  return out\n}\n\nconst recordCopy',
  ),
]
