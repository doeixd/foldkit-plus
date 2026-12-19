/**
 * Mutations of `Machine.each` over a keyed list: a step reads one row and
 * writes as the hand-written `Transition.patch` does. The time test bundles
 * the sources from disk, so a mutation applied in memory never reaches it;
 * the count of rows read stands for it.
 *   `pnpm mutate packages/metakit/test/machine-each.mutations.ts`
 */
const agreement = ['packages/metakit/test/each-agreement.test.ts']
const nestedKeys = ['packages/metakit/test/each-nested-keys.test.ts']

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
        find: '                where: matchesKey,\n                ...(packedValue === undefined ? {} : { value: packedValue }),\n                set: fields,\n                binder,',
        replace:
          '                where: elementCond,\n                ...(packedValue === undefined ? {} : { value: packedValue }),\n                set: fields,\n                binder,',
      },
    ],
    tests: agreement,
  },
  {
    name: "the lifted guard leaves out the child's guard",
    edits: [
      {
        file: '../src/machineEach.ts',
        find: '    then: toElement(transition.when.node),',
        replace: '    then: Node.Lit({ value: true }),',
      },
    ],
    tests: agreement,
  },
  {
    name: 'a keyed list the child sets is written as the array it was given',
    edits: [
      {
        file: '../src/ops/folds.ts',
        find: `    const fieldPlan = Option.flatMap(rowAst, ast => compileHoldPlan(ast, [field]))
    let stored: unknown
    if (Option.isSome(fieldPlan)) {
      const kept = fieldPlan.value.writeHolds.hold(value, held, element, !owned)
      if (Node.isRefusal(kept)) return kept
      if (owned && Object.is(held, kept)) continue
      if (!owned && kept === null) continue
      stored = kept
    } else {
      const inner = readable(held)
      if (Object.is(inner, value)) continue
      const kept =
        isHeldList(inner) && Array.isArray(value)
          ? inner.rebuild(value)
          : inner instanceof Set && Array.isArray(value)
            ? new Set(value)
            : value
      if (Node.isRefusal(kept)) return kept
      stored = Option.isOption(held) ? Option.fromNullOr(kept) : kept
    }`,
        replace: `    const inner = readable(held)
    if (Object.is(inner, value)) continue
    const stored = Option.isOption(held) ? Option.fromNullOr(value) : value`,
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
  {
    name: "a key named like a placed child's key is added beside the child's input, overwriting it",
    edits: [
      {
        file: '../src/machineEachInput.ts',
        find: 'Option.isSome(keyPropertyOf(childSchema.ast, key))',
        replace: 'false',
      },
    ],
    tests: nestedKeys,
  },
  {
    name: "a read of the child's input reads the placed input's top, not the child's under `input`",
    edits: [
      {
        file: '../src/machineEachRewrite.ts',
        find: '              ? nested\n                ? Node.Path({',
        replace: '              ? false\n                ? Node.Path({',
      },
    ],
    tests: nestedKeys,
  },
  {
    name: 'an opaque child is handed the placed input, not its own',
    edits: [
      {
        file: '../src/machineEachRewrite.ts',
        find: '(nested ? childInputOf(input) : stripKey(input, key))',
        replace: 'input',
      },
    ],
    tests: nestedKeys,
  },
  {
    name: 'a record that reads only the input reads it at the top of the placed input',
    edits: [
      {
        file: '../src/machineEach.ts',
        find: 'if (!readsState) return toElement(node)',
        replace: 'if (!readsState) return node',
      },
    ],
    tests: nestedKeys,
  },
  {
    name: "an opaque child's environment drops the rows outer folds hold",
    edits: [
      {
        file: '../src/machineEachRewrite.ts',
        find: '                ...(env as Readonly<Record<PropertyKey, unknown>>),\n',
        replace: '',
      },
    ],
    tests: nestedKeys,
  },
]
