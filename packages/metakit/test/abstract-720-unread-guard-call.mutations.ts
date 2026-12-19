/**
 * The checker names a custom operation its guard calls (#720): each mutation
 * drops the name, names a call the policy lets it read, or renames a verdict
 * that is not `Unknown`.
 * `pnpm mutate packages/metakit/test/abstract-720-unread-guard-call.mutations.ts`.
 */
const test = 'packages/metakit/test/abstract-720-unread-guard-call.test.ts'

export default [
  {
    name: 'the Unknown does not name the guard’s call',
    edits: [
      {
        file: '../src/abstract/stepCheck.ts',
        find: '          : namingUnreadGuardCalls(verdict, transition.when.node, options),\n',
        replace: '          : verdict,\n',
      },
    ],
    tests: [test],
  },
  {
    name: 'a call whose monotone claim the policy reads is named too',
    edits: [
      {
        file: '../src/abstract/stepCheck.ts',
        find: "Expr.RewritePolicy.applies(options?.rewritePolicy, op, 'monotone', options?.foreign)",
        replace: "Expr.RewritePolicy.applies(undefined, op, 'monotone', options?.foreign)",
      },
    ],
    tests: [test],
  },
  {
    name: 'a verdict that is not Unknown is renamed',
    edits: [
      {
        file: '../src/abstract/stepCheck.ts',
        find: '  if (!Verdict.isUnknown(verdict)) return verdict\n  const names',
        replace: '  const names',
      },
    ],
    tests: [test],
  },
]
