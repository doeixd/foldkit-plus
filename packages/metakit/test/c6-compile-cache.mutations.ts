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
        find: '        const admitted = yield* Effect.fromResult(\n          namingTransition(transition, stepAdmits(transition, input, supplied)),\n        )',
        replace: '        const admitted = { input, supplied }',
      },
    ],
    tests,
  },
  {
    name: 'a statement is keyed without its definition, so a changed one is served stale SQL',
    edits: [
      {
        file,
        find: '            fingerprint: executable as Digest,',
        replace: "            fingerprint: 'sha256:0' as Digest,",
      },
    ],
    tests,
  },
  {
    name: "the key ignores the compiler's identity",
    edits: [
      {
        file,
        find: '  id: compiler.id,',
        replace: "  id: '@doeixd/metakit/sql',",
      },
    ],
    tests,
  },
  {
    name: 'the key ignores the dialect',
    edits: [
      {
        file,
        find: '            profile: dialect,',
        replace: "            profile: 'any',",
        all: true,
      },
    ],
    tests,
  },
  {
    name: 'the key ignores the options',
    edits: [
      {
        file,
        find: "              statement: 'update-template',\n              table,\n              hasWhereId: Option.isSome(whereIdField),\n              whereIdField: Option.getOrElse(whereIdField, () => ''),",
        replace: "              statement: 'update-template',",
      },
    ],
    tests,
  },
  {
    name: "the key ignores a lowering's identity",
    edits: [
      {
        file,
        find: '    pairs.push([{ descriptor: { id, version } }, Option.some(identity)])',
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
    name: 'the key ignores front passes in targetIdentity',
    edits: [
      {
        file,
        find: "    ...(statement === 'check' ? {} : { front }),",
        replace: '',
      },
    ],
    tests,
  },
]
