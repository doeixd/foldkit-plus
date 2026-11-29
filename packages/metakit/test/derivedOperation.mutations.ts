/**
 * Mutation specification for `Operation.derived` & `Operation.expandDerived`.
 */
const tests = ['packages/metakit/test/derivedOperation.test.ts']

export default [
  {
    name: 'Operation.derived skips missing args check',
    edits: [
      {
        file: '../src/operation.ts',
        find: '  if (seen.size !== references.length) {',
        replace: '  if (false && seen.size !== references.length) {',
      },
    ],
    tests,
  },
  {
    name: 'Operation.expandDerived drops the function guard',
    edits: [
      {
        file: '../src/fn.ts',
        find: '    return wrap(guardedBy(conditions, subBody))',
        replace: '    return wrap(stored ? subBody : guardedBy(conditions, subBody))',
      },
    ],
    tests,
  },
  {
    name: 'Operation.derived runs definition.run instead of runChecked',
    edits: [
      {
        file: '../src/operation.ts',
        find: `        const result = definition.runChecked(env, { foreign })
        if (Result.isSuccess(result)) return result.success
        // Preserve the original refusal text when the body calls another operation.
        if (result.failure.phase === 'body' && Node.isRefusal(result.failure.cause)) {
          throw result.failure.cause
        }
        throw result.failure`,
        replace:
          '        return definition.run(env as Parameters<typeof definition.run>[0], { foreign })',
      },
    ],
    tests: [...tests, 'packages/metakit/test/t5-derived-foreign.test.ts'],
  },
  {
    name: 'Operation.derived ignores args order',
    edits: [
      {
        file: '../src/operation.ts',
        find: '  const orderedSchemas = order.map(name => definition.params[name]!) as unknown as Args',
        replace:
          '  order.splice(0, order.length, ...Object.keys(definition.params))\n  const orderedSchemas = order.map(name => definition.params[name]!) as unknown as Args',
      },
    ],
    tests,
  },
  {
    name: 'Operation.derived skips the missing returns throw',
    edits: [
      {
        file: '../src/operation.ts',
        find: `  const returns = Option.getOrThrowWith(
    definition.returnSchema,
    () =>
      new Error(
        \`[metakit] Operation.derived(\${spec.id}@\${spec.version}): definition needs a return Schema declared with .returns(schema)\`,
      ),
  )`,
        replace: '  const returns = Option.getOrElse(definition.returnSchema, () => Schema.Number)',
      },
    ],
    tests,
  },
  {
    name: 'Operation.expandDerived skips intermediate obligations',
    edits: [
      {
        file: '../src/fn.ts',
        find: '    for (const [index, ob] of parts.obligations.entries()) {',
        replace: '    for (const [index, ob] of (stored ? [] : parts.obligations).entries()) {',
      },
    ],
    tests,
  },
  {
    name: 'Operation.expandDerived skips maxNodes budget check',
    edits: [
      {
        file: '../src/operation.ts',
        find: '    if (budget > maxNodes) {',
        replace: '    if (false && budget > maxNodes) {',
      },
    ],
    tests,
  },
  {
    name: 'Operation.expandDerived drops the result guard',
    edits: [
      {
        file: '../src/fn.ts',
        find: "for (const cond of planConditions(returnPlan.value, subBody, 'fn: returns', stored)) {",
        replace:
          "for (const cond of stored ? [] : planConditions(returnPlan.value, subBody, 'fn: returns', stored)) {",
      },
    ],
    tests,
  },
  {
    name: 'Operation.expandDerived drops the argument guard',
    edits: [
      {
        file: '../src/fn.ts',
        find: 'conditions.push({ cond: optional ? allowNull(argNode, cond) : cond, contract })',
        replace:
          'if (!stored) conditions.push({ cond: optional ? allowNull(argNode, cond) : cond, contract })',
      },
    ],
    tests,
  },
  {
    name: 'Operation.expandDerived skips the unread-check test',
    edits: [
      {
        file: '../src/fn.ts',
        find: '    if (!(error instanceof UnstatedGuard)) throw error\n    throw new UnstatedGuard(',
        replace:
          "    if (!(error instanceof UnstatedGuard)) throw error\n    if (stored && error.message !== 'effect/schema/isInt') return []\n    throw new UnstatedGuard(",
      },
    ],
    tests,
  },
]
