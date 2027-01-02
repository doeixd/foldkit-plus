/**
 * Each place that asks about a caller's table and policy, made to ask about a
 * copy of the options, to read them again after it asked, or not to ask:
 * `pnpm mutate packages/plus/test/given-options.mutations.ts`.
 */
const tests = ['packages/plus/test/given-options.test.ts']
const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../../${file}`, find, replace }],
  tests,
})
/** A copy holds nothing the options inherit, and what a getter gives as plain data. */
const asksACopy = (name: string, file: string) =>
  mutation(
    `${name} asks about a copy`,
    file,
    'const asked = checkReaderOptions(options',
    'const asked = checkReaderOptions({ ...options }',
  )

export default [
  asksACopy('machineTools', 'agent/src/metakit.ts'),
  asksACopy('a form', 'form/src/metakitMembers.ts'),
  asksACopy('the Drizzle writer', 'remote-drizzle/src/index.ts'),
  asksACopy('convergence', 'sync/src/convergence.ts'),
  mutation(
    'covers asks about a copy',
    'remote/src/maintained/coverage.ts',
    'const reader = checkReaderOptions(options)',
    'const reader = checkReaderOptions({ ...options })',
  ),
  asksACopy('classifyOperation', 'remote/src/maintained/classify.ts'),
  asksACopy('reduce', 'remote/src/maintained/reduce.ts'),
  mutation(
    'a domain asks about a copy of its replay',
    'remote/src/replay.ts',
    'const asked = checkReaderOptions(given)',
    'const asked = checkReaderOptions({ ...given })',
  ),
  mutation(
    'a domain asks only when a write settles',
    'remote/src/layers.ts',
    'capabilities.replay = Option.map(capabilities.replay, askedReplay)',
    'capabilities.replay = capabilities.replay',
  ),
  mutation(
    'a domain takes a replay with no table for none',
    'remote/src/replay.ts',
    'if (foreign === undefined) {',
    'if (false) {',
  ),
  mutation(
    'reduce does not say that MetaKit did not make its table',
    'remote/src/maintained/reduce.ts',
    '  if (!table.ok) throw table.refusal\n',
    '',
  ),
  mutation(
    'what reduce gives can be changed',
    'remote/src/maintained/reduce.ts',
    'return Object.freeze({',
    'return Object.seal({',
  ),
  mutation(
    'the writer reads the policy again',
    'remote-drizzle/src/index.ts',
    "RewritePolicy.applies(asked.rewritePolicy, op, 'associative', bound)",
    "RewritePolicy.applies(options.rewritePolicy, op, 'associative', bound)",
  ),
  mutation(
    'convergence reads the options again',
    'sync/src/convergence.ts',
    'Pairs.idempotent(transition, asked)',
    'Pairs.idempotent(transition, options)',
  ),
  mutation(
    'covers reads the table again',
    'remote/src/maintained/coverage.ts',
    'foreign: reader.foreign,',
    'foreign: options?.foreign,',
  ),
]
