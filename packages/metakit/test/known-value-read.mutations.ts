/** Mutations of how a value known when a term is built takes a read's place. */
const change = (name: string, file: string, find: string, replace: string, survives?: string) => ({
  name,
  ...(survives === undefined ? {} : { survives }),
  edits: [{ file: `../src/${file}`, find, replace }],
  tests: ['packages/metakit/test/known-value-read.test.ts'],
})

export default [
  change(
    'a known value is read with no forms',
    'readLiteral.ts',
    'readSegments(env, path.segments, reads, path)',
    'readSegments(env, path.segments, reads)',
  ),
  change(
    'a known value stands as it was given',
    'replaceReads.ts',
    'const literal = readLiteral(read, at, value)',
    'const literal = read.segments.length === at ? Node.Lit({ value }) : readLiteral(read, at, value)',
  ),
  change(
    'a held list stays a held list in a literal',
    'readLiteral.ts',
    'unheldLiteral(read, reads)',
    'Option.some(read)',
  ),
  change(
    'a parameter fixed by Fn.partial is a literal, with its Options opened',
    'fnBuild.ts',
    '{ known: copy }',
    'Node.Lit({ value: copy })',
  ),
  change(
    'a fixed parameter invokes a getter during admission',
    'fnBuild.ts',
    'const field = descriptorOf(fixed, key)',
    'const field = { enumerable: true, value: Reflect.get(fixed, key) }',
  ),
  change(
    'a fixed parameter substitutes its original after checking a snapshot',
    'fnBuild.ts',
    '{ known: copy }',
    '{ known: field.value }',
  ),
  change(
    'shared fixed parameters read a new snapshot for every Schema',
    'fnBuild.ts',
    'field.value, undefined, state, memo)',
    'field.value, undefined, state, aliases(state))',
  ),
  change(
    'an Option a read leaves as it is held is opened in the literal',
    'readLiteral.ts',
    'if (effectOption(plain) !== undefined)',
    'if (false)',
  ),
  change(
    'a refused read of a known value is put in the term',
    'replaceReads.ts',
    '? computed.refuse(`cannot read the value given: ${literal.message}`)',
    '? Node.Lit({ value: literal })',
  ),
  change(
    'all the parameters of a call are given unread',
    'fnSubstitute.ts',
    'return argumentFor(\n          { known: Object',
    'if (entries.length > 0)\n          return Option.some({ given: Node.Lit({ value: Object.fromEntries(entries) }) })\n        return argumentFor(\n          { known: Object',
    "a call completes each argument by its parameter's Schema when it is built, and Fn.partial refuses such a clause, so the values are read ones already",
  ),
  change(
    'a clause that reads all the parameters misses the fixed ones',
    'fnSubstitute.ts',
    "root !== 'params' || argNodes.size === 0",
    "root !== 'params' || argNodes.size === 0 || head === undefined",
  ),
]
