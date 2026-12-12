/**
 * W4 step C6's kept SQL, broken in turn:
 * `pnpm mutate packages/metakit/test/c6-compile-cache.mutations.ts` checks
 * that a test fails for every one.
 */
const tests = ['packages/metakit/test/c6-compile-cache.test.ts']
const file = '../src/sqlStoredCompile.ts'

export default [
  {
    name: 'a kept update is served without checking the input (compiled-path soundness H2)',
    edits: [
      {
        file,
        find: 'yield* Effect.fromResult(namingTransition(transition, stepAdmits(transition, input)))',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a statement is keyed without its definition, so a changed one is served stale SQL',
    edits: [
      {
        file,
        find: '      fingerprint: definition,',
        replace: "      fingerprint: 'sha256:0' as Digest,",
      },
    ],
    tests,
  },
  {
    name: "the key ignores the compiler's identity",
    edits: [
      {
        file,
        find: '  version: `${compiler.version}+${Pipeline.identity(pipelineOf(statement, front))}`,',
        replace: '  version: `${Pipeline.identity(pipelineOf(statement, front))}`,',
      },
    ],
    tests,
  },
  {
    name: 'the key ignores the dialect',
    edits: [{ file, find: '      profile: dialect,', replace: "      profile: 'any'," }],
    tests,
  },
  {
    name: 'the key ignores the options',
    edits: [
      {
        file,
        find: '      assumptions: { statement, options: yield* canonicalOf(options, statement) },',
        replace: '      assumptions: { statement },',
      },
    ],
    tests,
  },
  {
    name: "the key ignores a lowering's identity",
    edits: [
      {
        file,
        find: "    pairs.push([namedBy(op, 'loweringIdentities'), Option.some(identity)])",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a lowering with no identity is keyed as if it had one',
    edits: [
      {
        file,
        find: '    if (identity === undefined) {',
        replace: '    if (identity === undefined) continue\n    if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'nothing compiled is kept',
    edits: [{ file, find: '    yield* keep(store, key, schema, sql)', replace: '' }],
    tests,
  },
  {
    name: 'a kept statement is never read',
    edits: [
      {
        file,
        find: '    if (Option.isSome(kept)) return { sql: kept.value, reused: true }',
        replace: '',
      },
    ],
    tests,
  },
]
