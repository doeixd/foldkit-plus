/**
 * A computed assignment landed on tested claims, broken in turn:
 * `pnpm mutate packages/remote-drizzle/test/claims.mutations.ts`.
 */
const tests = ['packages/remote-drizzle/test/claims.test.ts']
const reading = '../../entity/src/reading.ts'
const conformance = '../../entity/src/conformance/operator.ts'
const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit(
    'the writer asks a claim of no implementation (#941)',
    '../src/index.ts',
    'const bound = foreignOf(readingOf([expr]), binding.operators.memory)',
    'const bound = undefined',
  ),
  edit(
    'an entry is another implementation at each reading (#941)',
    reading,
    "(made[checked ? 'checked' : 'plain'] ??= operation",
    "(made[checked ? 'checked' : 'plain'] = operation",
  ),
  edit(
    'a checked table runs the unchecked implementation',
    reading,
    "made[checked ? 'checked' : 'plain']",
    'made.plain',
  ),
  edit(
    'a table without the operator is checked',
    conformance,
    'if (Option.isNone(table.get(descriptor))) {',
    'if (false) {',
  ),
  edit(
    'an operator an expression defines is checked',
    conformance,
    '  if (Option.isSome(descriptor.definedAs)) {\n    throw',
    '  if (false) {\n    throw',
  ),
]
