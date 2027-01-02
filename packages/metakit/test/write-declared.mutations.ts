/** `pnpm mutate packages/metakit/test/write-declared.mutations.ts` (#915) */
const tests = ['packages/metakit/test/write-declared.test.ts']

export default [
  {
    name: 'a speculative selector defeats an admitting union branch',
    edits: [
      {
        file: '../src/writeHoldsShape.ts',
        find: 'if (takes !== false) failed = takes',
        replace: 'if (takes !== false) return takes',
      },
    ],
    tests,
  },
  {
    name: "the writer's plan keeps an undeclared key again",
    edits: [
      {
        file: '../src/writeHoldsOf.ts',
        find: ': valuePlanAt(current, ancestors, intersection ? shared : planAt, context)',
        replace: ": valuePlanAt(current, ancestors, intersection ? shared : planAt, 'held')",
      },
    ],
    tests,
  },
  {
    name: 'the step runs a closed plan and keeps the undeclared key',
    edits: [
      {
        file: '../src/writeHolds.ts',
        find: '  if (closed || rest.signatures.length > 0) {\n    for (const key of ownKeys(record)) {',
        replace: '  if (false) {\n    for (const key of ownKeys(record)) {',
      },
    ],
    tests,
  },
  {
    name: "an untagged union's writer plan keeps a key no member declares",
    edits: [
      {
        file: '../src/writeHoldsShape.ts',
        find: 'const closed = closes\n  // An untagged record',
        replace: 'const closed = false\n  // An untagged record',
      },
    ],
    tests,
  },
  {
    name: "an untagged union's writer plan drops a key only a record of it declares",
    edits: [
      {
        file: '../src/writeHoldsShape.ts',
        find: 'rest = anyRestOf(structs)',
        replace: 'rest = noRest',
      },
    ],
    tests,
  },
  {
    name: "an untagged union's writer plan takes every key where a record is one of it",
    edits: [
      {
        file: '../src/writeHoldsShape.ts',
        find: 'if (takes === true) return Option.none()',
        replace: 'return Option.none()',
      },
    ],
    tests,
  },
  {
    name: "a struct with an index signature's writer plan: a closed one drops its keys",
    edits: [
      {
        file: '../src/writeHoldsShape.ts',
        find: 'rest = restOf(single, planOf, closes)',
        replace: 'rest = closes ? noRest : restOf(single, planOf, closes)',
      },
    ],
    tests,
  },
  {
    name: 'the keyed row path gives the list back though a changed row lost a key',
    edits: [
      {
        file: '../src/writeHolds.ts',
        find: '      if (rowsKept) return value',
        replace: '      return value',
      },
    ],
    tests,
  },
  {
    name: "a migration's upcast value is held by the held-form plan again, not the writer's",
    edits: [
      {
        file: '../src/migrationMake.ts',
        find: 'toHoldPlan: Option.map(writePlanOf(toAst, []),',
        replace: 'toHoldPlan: Option.map(Option.none<never>(),',
      },
    ],
    tests,
  },
  {
    name: "a compiled migration's upcast value keeps an undeclared key",
    edits: [
      {
        file: '../src/compileMigration.ts',
        find: 'const toPlanOpt = writePlanOf(toAst, [])',
        replace: 'const toPlanOpt = Option.none<{ readonly plan: never }>()',
      },
    ],
    tests,
  },
  {
    name: 'the printed plan is not closed',
    edits: [
      {
        file: '../src/passes/heldPrinted.ts',
        find: '...(closed ? { closed: true as const } : {}),',
        replace: '...{},',
      },
    ],
    tests,
  },
  {
    name: 'the compiled step keeps the undeclared key',
    edits: [
      {
        file: '../src/loweredHold.ts',
        find: "if (typeof phase !== 'object' && plan.closed === true) {",
        replace: 'if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'a recursive Schema is held one level deep',
    edits: [
      {
        file: '../src/writeHolds.ts',
        find: 'onSome: plan => applyHoldPlan(value, plan, before, state, phase),',
        replace: 'onSome: () => value,',
      },
    ],
    tests,
  },
  {
    name: 'the compiled keyed row path gives the list back though a changed row lost a key',
    edits: [
      {
        file: '../src/loweredRows.ts',
        find: 'if (rowsKept) {',
        replace: 'if (true) {',
      },
    ],
    tests,
  },
]
