/**
 * The one lowering refusal (compile-passes item F): each mutation makes a
 * target's refusal lose the term it names, the place around it, the pass
 * that keys a stored statement, or the kind a proof reads it as.
 * `pnpm mutate packages/metakit/test/target-refusal.mutations.ts`.
 */
const shared = 'packages/metakit/test/target-refusal.test.ts'
const lower = 'packages/metakit/test/lower.test.ts'
const stored = 'packages/metakit/test/c6-compile-cache.test.ts'

export default [
  {
    name: 'the JavaScript refusal drops the term it refuses',
    edits: [
      {
        file: '../src/compileScope.ts',
        find: 'node: node === undefined ? undefined : originOf(node),',
        replace: 'node: undefined,',
      },
    ],
    tests: [shared],
  },
  {
    name: "a machine arm's JavaScript refusal is not placed under the arm",
    edits: [
      {
        file: '../src/compileLower.ts',
        find: 'if (error instanceof LowerUnsupportedError) throw within(error, tag)',
        replace: 'if (error instanceof LowerUnsupportedError) throw error',
      },
    ],
    tests: [lower],
  },
  {
    name: 'the SQL refusal of a custom operation names its first argument',
    edits: [
      {
        file: '../src/sqlLowering.ts',
        find: 'an argument of it is not known to be within its argument Schema`,\n            current,\n',
        replace:
          'an argument of it is not known to be within its argument Schema`,\n            args[0],\n',
      },
    ],
    tests: [shared],
  },
  {
    name: "the solver's refusal of a custom operation drops the term it refuses",
    edits: [
      {
        file: '../src/prove/lowerNode.ts',
        find: 'throw unsupported(`the foreign operation ${op.id}@${op.version}`, node)',
        replace: 'throw unsupported(`the foreign operation ${op.id}@${op.version}`)',
      },
    ],
    tests: [shared],
  },
  {
    name: 'a refusal names the wrong target',
    edits: [
      {
        file: '../src/passes/error.ts',
        find: 'new LowerUnsupportedError({\n    target,\n',
        replace: "new LowerUnsupportedError({\n    target: 'js',\n",
      },
    ],
    tests: [shared],
  },
  {
    name: "a stored statement's key leaves out its pipeline",
    edits: [
      {
        file: '../src/sqlStoredCompile.ts',
        find: `  version: targetIdentity({
    target: compiler.target,
    capability: capabilityOf(statement),
    ...(statement === 'check' ? {} : { front }),
    ending: 'text',
  }).digest,`,
        replace: "  version: 'static',",
      },
    ],
    tests: [stored],
  },
  {
    name: 'a goal the solver cannot lower is undecided for another reason',
    edits: [
      {
        file: '../src/prove/solve.ts',
        find: "undecided(`z3 lowering unsupported: ${detail}`, 'unsupported', detail)",
        replace: "undecided(`z3 lowering unsupported: ${detail}`, 'opaque', detail)",
      },
    ],
    tests: ['packages/metakit/test/nested-fold-readers.test.ts'],
  },
]
