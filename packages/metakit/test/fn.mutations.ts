/**
 * Mutation specification for `@doeixd/metakit/fn` (`packages/metakit/src/fn.ts` & `src/prove/fn.ts`).
 */
export default [
  {
    name: 'fn: a projection in a parameter check names another subject',
    edits: [
      {
        file: '../src/fnGuardedCall.ts',
        find: 'projectArg(value, segments, subject)',
        replace: 'projectArg(value, segments, GuardSubject.Result())',
      },
    ],
    tests: ['packages/metakit/test/fn-deferred.test.ts'],
  },
  {
    name: 'fn: an unstated parameter check names the result',
    edits: [
      {
        file: '../src/fnGuardedCall.ts',
        find: 'planConditions(plan, argNode, GuardSubject.Param({ name }), integer)',
        replace: 'planConditions(plan, argNode, GuardSubject.Result(), integer)',
      },
    ],
    tests: ['packages/metakit/test/fn-deferred.test.ts'],
  },
  {
    name: 'fn: an unstated obligation check names the result',
    edits: [
      {
        file: '../src/fnGuardedCall.ts',
        find: 'GuardSubject.Obligation({ kind: ob.kind, label: ob.label })',
        replace: 'GuardSubject.Result()',
      },
    ],
    tests: ['packages/metakit/test/fn-deferred.test.ts'],
  },
  {
    name: 'fn: an unstated return check names a parameter',
    edits: [
      {
        file: '../src/fnGuardedCall.ts',
        find: 'planConditions(returnPlan.value, subBody, GuardSubject.Result(), integer)',
        replace:
          "planConditions(returnPlan.value, subBody, GuardSubject.Param({ name: 'result' }), integer)",
      },
    ],
    tests: ['packages/metakit/test/fn-deferred.test.ts'],
  },
  {
    name: 'fn: a deferred isInt check forgets where it sits',
    edits: [
      {
        file: '../src/fnGuardedCall.ts',
        find: 'throw new UnstatedCheck(isIntId, at, Option.some(isIntId))',
        replace: 'throw new UnstatedCheck(isIntId, [], Option.some(isIntId))',
      },
    ],
    tests: ['packages/metakit/test/fn-deferred.test.ts'],
  },
  {
    name: 'fn: an unstated Schema check drops its id',
    edits: [
      {
        file: '../src/fnGuardedCall.ts',
        find: 'Unstated.SchemaCheck({ subject, at, id, describe })',
        replace: 'Unstated.SchemaCheck({ subject, at, id: Option.none(), describe })',
      },
    ],
    tests: ['packages/metakit/test/fn-deferred.test.ts'],
  },
  {
    name: 'fn: a projection off a computed argument is reported as off an Opaque node',
    edits: [
      {
        file: '../src/fnSubstitute.ts',
        find: 'throw unprojectable(subject, rest, ProjectedFrom.Computed())',
        replace: 'throw unprojectable(subject, rest, ProjectedFrom.Opaque())',
      },
    ],
    tests: ['packages/metakit/test/fn-deferred.test.ts'],
  },
  {
    name: 'fn: a decoding parameter is reported as refusing null',
    edits: [
      {
        file: '../src/fnGuardedCall.ts',
        find: '    if (needsDecoding) {\n      throw new UnstatedGuard({ reason: Unstated.SymbolicDecode({ param: name }) })',
        replace:
          '    if (needsDecoding) {\n      throw new UnstatedGuard({ reason: Unstated.ExplicitNull({ param: name }) })',
      },
    ],
    tests: ['packages/metakit/test/fn-deferred.test.ts'],
  },
  {
    name: 'fn: an optional parameter refusing null is reported as decoding',
    edits: [
      {
        file: '../src/fnGuardedCall.ts',
        find: 'Unstated.ExplicitNull({ param: name })',
        replace: 'Unstated.SymbolicDecode({ param: name })',
      },
    ],
    tests: ['packages/metakit/test/fn-deferred.test.ts'],
  },
  {
    name: 'fn: an Opaque substitution forgets the node it met',
    edits: [
      {
        file: '../src/fnSubstitute.ts',
        find: 'Unstated.OpaqueSubstitution({ name })',
        replace: "Unstated.OpaqueSubstitution({ name: 'opaque' })",
      },
    ],
    tests: ['packages/metakit/test/fn.test.ts'],
  },
  {
    name: 'fn: a whole params read is reported as an Opaque substitution',
    edits: [
      {
        file: '../src/fnSubstitute.ts',
        find: 'Unstated.WholeParams()',
        replace: "Unstated.OpaqueSubstitution({ name: 'params' })",
      },
    ],
    tests: ['packages/metakit/test/fn-deferred.test.ts'],
  },
  {
    name: 'fn: guard uses the success label for a failed contract named ok',
    edits: [
      {
        file: '../src/fnGuard.ts',
        find: "(contract === 'ok' ? 'pass' : 'ok')",
        replace: "'ok'",
      },
    ],
    tests: ['packages/metakit/test/fn-deferred.test.ts'],
  },
  {
    name: 'fn: guardOf accepts a match with a fallback',
    edits: [
      {
        file: '../src/fnGuard.ts',
        find: ' || Option.isSome(node.otherwise)',
        replace: '',
      },
    ],
    tests: ['packages/metakit/test/fn-deferred.test.ts'],
  },
  {
    name: 'fn: SQL lowering does not recognise a guard',
    edits: [
      {
        file: '../src/sqlLowering.ts',
        find: '        const guard = guardOf(matchNode)\n        if (Option.isSome(guard)) {',
        replace:
          '        const guard = guardOf(matchNode)\n        if (false && Option.isSome(guard)) {',
      },
    ],
    tests: ['packages/metakit/test/fn-deferred.test.ts'],
  },
  {
    name: 'fn: a projection failure is wrapped again as an unstated check',
    edits: [
      {
        file: '../src/fnGuardedCall.ts',
        find: '    if (!(error instanceof UnstatedCheck)) throw error\n    const { describe, at, id } = error',
        replace:
          '    if (!(error instanceof UnstatedCheck || error instanceof UnstatedGuard)) throw error\n    const { describe, at, id } = error',
      },
    ],
    tests: ['packages/metakit/test/fn-deferred.test.ts'],
  },
  {
    name: 'fn: deferred throws the unstated guard',
    edits: [
      {
        file: '../src/fnBuild.ts',
        find: '      if (error instanceof UnstatedGuard) return Result.fail(error)',
        replace: '',
      },
    ],
    tests: ['packages/metakit/test/fn-deferred.test.ts'],
  },
  {
    name: 'fn: deferred forgets that null names an absent optional argument',
    edits: [
      {
        file: '../src/fnBuild.ts',
        find: "optional && Node.$is('Lit')(node) && node.value === null",
        replace: 'false',
      },
    ],
    tests: ['packages/metakit/test/fn-deferred.test.ts'],
  },
  {
    name: 'fn: keep a body that reads the element of a fold it is not inside',
    edits: [
      {
        file: '../src/fnBuild.ts',
        find: '    if (Option.isSome(Node.unbound(part.node))) {',
        replace: '    if (false && Option.isSome(Node.unbound(part.node))) {',
      },
    ],
    tests: ['packages/metakit/test/binders.test.ts'],
  },
  {
    name: 'fn: skip returnSchema check in runChecked',
    edits: [
      {
        file: '../src/fnRun.ts',
        find: '    if (Option.isSome(checkReturn) && !checkReturn.value(result)) {',
        replace: '    if (false && Option.isSome(checkReturn) && !checkReturn.value(result)) {',
      },
    ],
    tests: ['packages/metakit/test/fn.test.ts'],
  },
  {
    name: 'fn: skip ensures check in runChecked',
    edits: [
      {
        file: '../src/fnRun.ts',
        find: '    for (const e of parts.ensuresClauses) {\n      try {',
        replace: '    for (const e of [] as typeof parts.ensuresClauses) {\n      try {',
      },
    ],
    tests: ['packages/metakit/test/fn.test.ts'],
  },
  {
    name: 'prove/fn: drop well-definedness goal',
    edits: [
      {
        file: '../src/prove/fn.ts',
        find: '  const goals: Array<Node.Node> = [definedGoal, ...neverRefused]',
        replace: '  const goals: Array<Node.Node> = [...neverRefused]',
      },
    ],
    tests: ['packages/metakit/test/fn.test.ts'],
  },
  {
    name: 'fn: skip Opaque check in substituteArgs',
    edits: [
      {
        file: '../src/fnSubstitute.ts',
        find: 'const substituteArgNodes = (\n  node: Node.Node,\n  argNodes: ReadonlyMap<string, Node.Node>,\n): Node.Node => {\n  assertNoOpaque(node)',
        replace:
          'const substituteArgNodes = (\n  node: Node.Node,\n  argNodes: ReadonlyMap<string, Node.Node>,\n): Node.Node => {',
      },
    ],
    tests: ['packages/metakit/test/fn.test.ts'],
  },
  {
    name: 'fn: skip expansion budget check in Fn.iterate',
    edits: [
      {
        file: '../src/fnCombinators.ts',
        find: '    if (countNodesCapped(acc.body.node, maxNodes) > maxNodes) {',
        replace: '    if (false && countNodesCapped(acc.body.node, maxNodes) > maxNodes) {',
      },
    ],
    tests: ['packages/metakit/test/fn.test.ts'],
  },
] as const
