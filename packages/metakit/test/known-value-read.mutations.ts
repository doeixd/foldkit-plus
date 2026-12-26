/** Mutations of how a value known when a term is built takes a read's place. */
const change = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests: ['packages/metakit/test/known-value-read.test.ts'],
})

export default [
  change(
    'a known value is read with no forms',
    'readLiteral.ts',
    'readSegments(env, path.segments, reads, path.forms)',
    'readSegments(env, path.segments, reads)',
  ),
  change(
    'a known value stands as it was given',
    'fnSubstitute.ts',
    'Lit: ({ value }) => literalRead(read, at, value),',
    'Lit: lit => (rest.length === 0 ? lit : literalRead(read, at, lit.value)),',
  ),
  change(
    'a held list stays a held list in a literal',
    'readLiteral.ts',
    "unheld(read, reads, 'literal')",
    'read',
  ),
  change(
    'a refused read of a known value is put in the term',
    'fnSubstitute.ts',
    'if (!Node.isRefusal(literal)) return literal',
    'if (!Node.isRefusal(literal)) return literal\n  if (at > 0) return Node.Lit({ value: literal })',
  ),
  change(
    'all the parameters of a call are given unread',
    'fnSubstitute.ts',
    'literalRead(path, 1, Object.fromEntries(entries))',
    'Node.Lit({ value: Object.fromEntries(entries) })',
  ),
  change(
    'a clause that reads all the parameters misses the fixed ones',
    'fnSubstitute.ts',
    "root !== 'params' || argNodes.size === 0",
    "root !== 'params' || argNodes.size === 0 || head === undefined",
  ),
]
