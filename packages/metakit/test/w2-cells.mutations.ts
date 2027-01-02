/**
 * Mutations for the W2 cells: a derived operation's inner implementations,
 * `Machine.each` and a postcondition, and what a guarded `Fn` call states.
 * Run with: `pnpm mutate packages/metakit/test/w2-cells.mutations.ts`
 */
const allowlist = [
  'packages/metakit/test/composition-table.test.ts',
  'packages/metakit/test/t5-derived-foreign.test.ts',
  'packages/metakit/test/w2-cells-allowlist.test.ts',
]
const guard = ['packages/metakit/test/w2-cells-guard.test.ts']

export default [
  {
    name: 'a derived body merges its definition-time table again',
    edits: [
      {
        file: '../src/operationDerived.ts',
        find: 'const result = runChecked(definition, env, { foreign })',
        replace:
          'const result = runChecked(definition, env, { foreign: { ...given.foreign, ...foreign } })',
      },
    ],
    tests: allowlist,
  },
  {
    name: 'implementations skips a derived operation’s requirements',
    edits: [
      {
        file: '../src/operationImplementations.ts',
        find: '    if (implementation.requires !== undefined) tables.push(implementation.requires)\n',
        replace: '',
      },
    ],
    tests: allowlist,
  },
  {
    name: 'implementations lets a second brought implementation of one key win silently',
    edits: [
      {
        file: '../src/operationImplementations.ts',
        find: 'if (brought !== undefined && brought.entry !== implementation.entry) {',
        replace: 'if (false) {',
      },
    ],
    tests: allowlist,
  },
  {
    name: 'Machine.each stops refusing a child postcondition',
    edits: [
      {
        file: '../src/machineEach.ts',
        find: '      Option.isSome((transition as Transition.Transition<Child, unknown, unknown, unknown>).ensures)\n',
        replace: '      false\n',
      },
    ],
    tests: ['packages/metakit/test/composition-table.test.ts'],
  },
  {
    name: 'the guarded call drops the literal condition',
    edits: [
      {
        file: '../src/fnGuardPlan.ts',
        find: '      compare(inOp, target, candidates),\n',
        replace: '',
      },
      {
        file: '../src/fnGuardPlan.ts',
        find: '      ? target => [compare(isOp, target, ast.literal)]',
        replace: '      ? () => []',
      },
    ],
    tests: guard,
  },
  {
    name: 'the guarded call discharges isInt on a term that is not an integer',
    edits: [
      {
        file: '../src/fnGuardedCall.ts',
        find: '  integerValued(value) ? [] : integerConditions(value)',
        replace: '  []',
      },
    ],
    tests: guard,
  },
  {
    name: 'the guarded call stops discharging isInt on an operation with an integer result',
    edits: [
      {
        file: '../src/fnGuardedCall.ts',
        find: "  (Node.$is('Call')(node) &&\n",
        replace: '  (false &&\n',
      },
    ],
    tests: ['packages/metakit/test/composition-table.test.ts'],
  },
  {
    name: 'the guarded call drops a tagged union member’s checks',
    edits: [
      {
        file: '../src/fnGuardPlan.ts',
        find: '      compare(inOp, tag, values),\n      ...members.flatMap',
        replace: '      compare(inOp, tag, values),\n      ...members.slice(0, 0).flatMap',
      },
    ],
    tests: guard,
  },
  {
    name: 'the guarded call no longer throws on a check it cannot state',
    edits: [
      {
        file: '../src/fnGuardPlan.ts',
        find: '      if (unread !== undefined) throw new UnstatedCheck(unread.describe, at, unread.id)\n',
        replace: '',
      },
    ],
    tests: guard,
  },
]
