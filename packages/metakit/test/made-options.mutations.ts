/**
 * What each reader does with a table or a policy MetaKit did not make:
 * `pnpm mutate packages/metakit/test/made-options.mutations.ts`.
 */
const tests = ['packages/metakit/test/made-options.test.ts']
const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  mutation(
    'a reader over nodes takes a table nobody asked about',
    '../src/optionReads.ts',
    "isAuthentic('table', foreign) ?",
    "isAuthentic('table', foreign) || foreign !== undefined ?",
  ),
  mutation(
    'a reader over nodes takes a policy nobody asked about',
    '../src/optionReads.ts',
    "rewritePolicy === undefined || isAuthentic('policy', rewritePolicy)",
    "rewritePolicy === undefined || isAuthentic('policy', rewritePolicy) || true",
  ),
  mutation(
    'a check that throws takes a table nobody asked about',
    '../src/implementationTable.ts',
    "  if (!isAuthentic('table', table)) throw unmadePart(caller, UNMADE_TABLE)\n",
    '',
  ),
  mutation(
    'a table gives out the map it is read from',
    '../src/implementationTableMake.ts',
    'return { name, entries: new Map(entries) }',
    'return { name, entries }',
  ),
  mutation(
    'restrict keeps the last operation listed of an id and version',
    '../src/operationImplementations.ts',
    'const kept = operations.map(op => [bindingKey(op, caller), op] as const)',
    'const kept = [...new Map(operations.map(op => [bindingKey(op, caller), op] as const))]',
  ),
  mutation(
    'whether two transitions commute is asked under options MetaKit refuses',
    '../src/transitionCommutes.ts',
    '  if (!asked.ok) return walk(asked.refusal.detail)\n  // cast: the readers take the erased AnyTransition; State, Input and Supplied are invariant in a Transition (schemas and env), so no overlap is found',
    "  if (!asked.ok) throw new Error('unread')\n  // cast: the readers take the erased AnyTransition; State, Input and Supplied are invariant in a Transition (schemas and env), so no overlap is found",
  ),
  mutation(
    'whether a transition is idempotent is asked under options MetaKit refuses',
    '../src/transitionCommutes.ts',
    '  if (!asked.ok) return walk(asked.refusal.detail)\n  // cast: same erasure as in commutes above',
    "  if (!asked.ok) throw new Error('unread')\n  // cast: same erasure as in commutes above",
  ),
]
