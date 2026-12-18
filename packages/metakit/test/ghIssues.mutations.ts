/**
 * Mutation spec verifying the tests for GitHub issues #638, #639, and #641 can fail.
 */
export default [
  {
    name: 'optional-union-refinement-dropped',
    edits: [
      {
        file: '../src/exprRules.ts',
        find: 'if (nullish.length > 0 && presentMembers.length === 1) {',
        replace: 'if (false && nullish.length > 0 && presentMembers.length === 1) {',
      },
    ],
    tests: ['packages/metakit/test/rules.test.ts'],
  },
  {
    name: 'inspect-check-annotation-skipped',
    edits: [
      {
        file: '../src/inspect.ts',
        find: '  if (ast.checks !== undefined) {\n    const found = fromChecks(ast.checks)\n    if (Option.isSome(found)) return found\n  }\n  const direct = ast.annotations?.[key]',
        replace:
          '  if (false && ast.checks !== undefined) {\n    const found = fromChecks(ast.checks)\n    if (Option.isSome(found)) return found\n  }\n  const direct = ast.annotations?.[key]',
      },
    ],
    tests: ['packages/metakit/test/inspect.test.ts'],
  },
  {
    name: 'nested-rows-binder-collision',
    edits: [
      {
        file: '../src/ops/arr.ts',
        find: `    const name = \`Arr.\${kind.id}\`
    const binder = Node.binder()`,
        replace: `    const name = \`Arr.\${kind.id}\`
    const shared = globalThis as { metakitBinder?: Node.Binder }
    const binder = (shared.metakitBinder ??= Node.binder())`,
      },
    ],
    tests: ['packages/metakit/test/rows.test.ts'],
  },
]
