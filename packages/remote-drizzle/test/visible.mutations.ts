/**
 * A binding's visible rows, dropped on each path a table is read by:
 * `pnpm mutate packages/remote-drizzle/test/visible.mutations.ts`.
 */
const file = '../src/index.ts'
const tests = ['packages/remote-drizzle/test/visible.test.ts']

export default [
  {
    name: 'a rule answered as an Effect is used as SQL',
    edits: [
      {
        file: '../src/visible.ts',
        find: 'return Effect.isEffect(admits) ? admits : Effect.succeed(admits)',
        replace: 'return Effect.succeed(admits as never)',
      },
    ],
    tests,
  },
  {
    name: 'a read by id ignores the rule',
    edits: [
      {
        file,
        find: '            yield* visibleFor(binding, context.principal),',
        replace: '            undefined,',
      },
    ],
    tests,
  },
  {
    name: "a list ignores its target's rule",
    edits: [
      {
        file: '../src/through.ts',
        find: 'and(yield* visibleFor(found.target, principal), ...admits)',
        replace: 'and(...admits)',
      },
    ],
    tests,
  },
  {
    name: "a one relation ignores its target's rule",
    edits: [
      {
        file,
        find: 'const targetVisible = yield* visibleFor(relation.entity, context.principal)',
        replace: 'const targetVisible = undefined',
      },
    ],
    tests,
  },
  {
    name: 'a count ignores the rule',
    edits: [
      {
        file,
        find: 'computed.where, ...shown)',
        replace: 'computed.where)',
      },
    ],
    tests,
  },
  {
    name: 'a query ignores the rule',
    edits: [
      {
        file,
        find: '          binding.visible,\n          ...(linkRules',
        replace: '          ...(linkRules',
      },
    ],
    tests,
  },
  {
    name: 'a relation page’s cursor is placed by a row hidden from its reader',
    edits: [
      {
        file,
        find: 'pointsAny(side.parent, parentKeys), ...shown)',
        replace: 'pointsAny(side.parent, parentKeys))',
      },
    ],
    tests,
  },
]
