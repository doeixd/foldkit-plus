const implementsFile = '../src/prove/implements.ts'
const emitsFile = '../src/prove/implementsEmits.ts'
const tests = ['packages/metakit/test/prove-implements.test.ts']

export default [
  {
    name: 'missing runtime Schemas returns Unknown (missing-env)',
    edits: [
      {
        file: implementsFile,
        find: 'Option.isNone(transition.stateSchema) ||',
        replace: 'false ||',
      },
    ],
    tests,
  },
  {
    name: 'carried.length > 0 returns Unknown (unsupported)',
    edits: [
      {
        file: implementsFile,
        find: 'if (transition.carried.length > 0) {',
        replace: 'if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'stateSchema rejects Weaker/Stronger schemas as False (invariant position)',
    edits: [
      {
        file: implementsFile,
        find: "const stateCheck = yield* checkBoundary(\n      'state',\n      contract.stateSchema,\n      transition.stateSchema.value,\n      false,\n    )",
        replace:
          "const stateCheck = yield* checkBoundary(\n      'state',\n      contract.stateSchema,\n      transition.stateSchema.value,\n      true,\n    )",
      },
    ],
    tests,
  },
  {
    name: 'inputSchema rejects Stronger schemas as False (contravariant position)',
    edits: [
      {
        file: implementsFile,
        find: 'Stronger: ({ witness }) =>\n            Result.fail(Verdict.False(Option.some(prefixWitness(role, witness)))),',
        replace: 'Stronger: () => Result.succeed({ matched: false }),',
      },
    ],
    tests,
  },
  {
    name: 'guard refinement check refutes narrower transition.when',
    edits: [
      {
        file: implementsFile,
        find: '} else if (Verdict.isTrue(guardTier3.success.value)) {',
        replace: '} else if (true) {',
      },
    ],
    tests,
  },
  {
    name: 'guard replay accepts GuardRefused failures',
    edits: [
      {
        file: '../src/refusalClaims.ts',
        find: 'GuardRefused: true,',
        replace: 'GuardRefused: false,',
      },
    ],
    tests,
  },
  {
    name: 'Obligation 3 narrows inputSchema to I_c for contract.ensures on widened input',
    edits: [
      {
        file: implementsFile,
        find: 'inputSchema: Option.some(iC),',
        replace: 'inputSchema: transition.inputSchema,',
      },
    ],
    tests,
  },
  {
    name: 'Obligation 3 strips unrelated transition.ensures',
    edits: [
      {
        file: implementsFile,
        find: 'const view = withProofView(transition, { ensures: ensuresOpt })',
        replace: 'const view = withProofView(transition, { ensures: transition.ensures })',
      },
    ],
    tests,
  },
  {
    name: 'Obligation 4 lowers structurally mismatched emits to Lit(false)',
    edits: [
      {
        file: emitsFile,
        find: 'if (Option.isSome(emitFieldProblem(emitSpec, declaredSchema.ast))) {\n        goal = lit(false)\n      }',
        replace: 'if (false) {\n        goal = lit(false)\n      }',
      },
    ],
    tests,
  },
  {
    name: 'Obligation 4 rejects excess undeclared fields during replay',
    edits: [
      {
        file: emitsFile,
        find: 'return leavesDomain(rec)',
        replace: 'return false',
      },
    ],
    tests,
  },
  {
    name: 'Obligation 4 checks declared emit payload refinements via recordFits',
    edits: [
      {
        file: emitsFile,
        find: "goal = recordFits(\n            declaredSchema.ast,\n            [],\n            actual?.record ?? emitRecord(emitSpec),\n            shape,\n            ['state'],\n            actual === undefined ? 'emitted' : 'placed',\n          )",
        replace: 'goal = lit(true)',
      },
    ],
    tests,
  },
  {
    name: 'budget exhaustion returns Unknown immediately',
    edits: [
      {
        file: implementsFile,
        find: 'const leftMs = (): number => remainingBudget(totalMs, startedAt, Date.now())',
        replace: 'const leftMs = (): number => 10_000',
      },
    ],
    tests,
  },
]
