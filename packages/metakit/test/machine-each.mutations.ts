/**
 * Mutations of `Machine.each` over a keyed list: a step reads one row and
 * writes as the hand-written `Transition.patch` does. The time test bundles
 * the sources from disk, so a mutation applied in memory never reaches it;
 * the count of rows read stands for it.
 *   `pnpm mutate packages/metakit/test/machine-each.mutations.ts`
 */
const agreement = ['packages/metakit/test/each-agreement.test.ts']

export default [
  {
    name: "a fold's `if pin then x else false` test pins no row",
    edits: [
      {
        file: '../src/keyedPin.ts',
        find: '      ? pinned(test.cond, binder)\n      : undefined',
        replace: '      ? undefined\n      : undefined',
      },
    ],
    tests: agreement,
  },
  {
    name: "the lifted patch picks its row by the child's guard too, as patchWhere",
    edits: [
      {
        file: '../src/machineEach.ts',
        find: 'where: matchesKey, set: fields, binder',
        replace: 'where: elementCond, set: fields, binder',
      },
    ],
    tests: agreement,
  },
  {
    name: "the lifted guard leaves out the child's guard",
    edits: [
      {
        file: '../src/machineEach.ts',
        find: '    then: [toElement(transition.when.node), ...conditions]',
        replace: '    then: [Node.Lit({ value: true }), ...conditions]',
      },
    ],
    tests: agreement,
  },
  {
    name: 'a keyed list the child sets is written as the array it was given',
    edits: [
      {
        file: '../src/ops/folds.ts',
        find: 'isHeldList(held) && Array.isArray(value) ? held.rebuild(value) : value',
        replace: 'value',
      },
    ],
    tests: agreement,
  },
  {
    name: "the child's step on a row runs once per field that reads it",
    edits: [
      {
        file: '../src/machineEach.ts',
        find: '    stepped.set(env, result)\n',
        replace: '',
      },
    ],
    tests: agreement,
    survives:
      'Only the time changes: every field reads the same step of the same row, and no row machine here writes below two top fields.',
  },
]
