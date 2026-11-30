/**
 * Mutation specification for `Operation.derived` & `Operation.expandDerived`.
 */
const tests = ['packages/metakit/test/derivedOperation.test.ts']

export default [
  {
    name: 'Operation.derived builds calls with the wrong arity',
    edits: [
      {
        file: '../src/operationDefine.ts',
        find: 'if (args.length !== descriptor.args.length) {',
        replace: 'if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'Operation.expandDerived treats an own-null argument as absence',
    edits: [
      {
        file: '../src/operationDerived.ts',
        find: "          derivedOp.descriptor.nulls === 'own' &&",
        replace: '          false &&',
      },
    ],
    tests,
  },
  {
    name: 'Operation.derived skips missing args check',
    edits: [
      {
        file: '../src/operationDerived.ts',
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
        file: '../src/fnGuardedCall.ts',
        find: '  return guard(conditions, subBody)',
        replace: '  return integer === deferredInteger ? subBody : guard(conditions, subBody)',
      },
    ],
    tests,
  },
  {
    name: 'Operation.derived runs definition.run instead of runChecked',
    edits: [
      {
        file: '../src/operationDerived.ts',
        find: `        const result = definition.runChecked(env, { foreign })
        if (Result.isSuccess(result)) return result.success
        // A refusal a term gave comes back unchanged, as the expansion's does; thrown, it
        // would become \`failed\`. A contract that did not hold keeps its own reason.
        if (Node.isRefusal(result.failure.cause)) return result.failure.cause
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
        file: '../src/operationDerived.ts',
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
        file: '../src/operationDerived.ts',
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
        file: '../src/fnGuardedCall.ts',
        find: '  for (const [index, ob] of parts.obligations.entries()) {',
        replace:
          '  for (const [index, ob] of (integer === deferredInteger ? [] : parts.obligations).entries()) {',
      },
    ],
    tests,
  },
  {
    name: 'Operation.expandDerived skips maxNodes budget check',
    edits: [
      {
        file: '../src/operationDerived.ts',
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
        file: '../src/fnGuardedCall.ts',
        find: 'for (const cond of planConditions(returnPlan.value, subBody, GuardSubject.Result(), integer)) {',
        replace:
          'for (const cond of integer === deferredInteger ? [] : planConditions(returnPlan.value, subBody, GuardSubject.Result(), integer)) {',
      },
    ],
    tests,
  },
  {
    name: 'Operation.expandDerived drops the argument guard',
    edits: [
      {
        file: '../src/fnGuardedCall.ts',
        find: 'conditions.push({ cond: optional ? allowNull(argNode, cond) : cond, contract })',
        replace:
          'if (integer !== deferredInteger) conditions.push({ cond: optional ? allowNull(argNode, cond) : cond, contract })',
      },
    ],
    tests,
  },
  {
    name: 'Operation.expandDerived skips the unread-check test',
    edits: [
      {
        file: '../src/fnGuardedCall.ts',
        find: '    if (!(error instanceof UnstatedCheck)) throw error\n    const { describe, at, id } = error',
        replace:
          "    if (!(error instanceof UnstatedCheck)) throw error\n    if (integer === deferredInteger && error.message !== 'effect/schema/isInt') return []\n    const { describe, at, id } = error",
      },
    ],
    tests,
  },
]
