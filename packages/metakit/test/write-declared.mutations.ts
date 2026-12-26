/** `pnpm mutate packages/metakit/test/write-declared.mutations.ts` (#915) */
const tests = ['packages/metakit/test/write-declared.test.ts']

export default [
  {
    name: "the writer's plan keeps an undeclared key again",
    edits: [
      {
        file: '../src/writeHoldsOf.ts',
        find: 'const build = () => valuePlanAt(current, ancestors, intersection ? shared : planAt, context)',
        replace:
          "const build = () => valuePlanAt(current, ancestors, intersection ? shared : planAt, 'held')",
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
        find: '? anyRestOf(structs)',
        replace: '? noRest',
      },
    ],
    tests,
  },
  {
    name: "an untagged union's writer plan takes every key where a record is one of it",
    edits: [
      {
        file: '../src/writeHoldsShape.ts',
        find: '(signatures.some(({ keys }) => takesKey(keys, key)) ? Option.none() : undefined)',
        replace: 'Option.none()',
      },
    ],
    tests,
  },
  {
    name: "a struct with an index signature's writer plan: a closed one drops its keys",
    edits: [
      {
        file: '../src/writeHoldsShape.ts',
        find: 'const rest = restOf(member, planOf, closes)',
        replace: 'const rest = closes ? noRest : restOf(member, planOf, closes)',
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
        find: 'toHoldPlan: Option.map(writePlanOf(toRebuilt.ast, []),',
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
        find: 'const toPlanOpt = writePlanOf(toRebuilt.ast, [])',
        replace: 'const toPlanOpt = Option.none<{ readonly plan: never }>()',
      },
    ],
    tests,
  },
  {
    name: "the checker reads a Rec.make field's hold against the held-form plan again",
    edits: [
      {
        file: '../src/writeHoldsJoin.ts',
        find: 'fieldPlanOf(targetAst, []),',
        replace: 'compileHoldPlan(targetAst, []),',
      },
    ],
    tests,
  },
  {
    name: "Transition.replace attaches the held-form plan again, not the writer's",
    edits: [
      {
        file: '../src/transitionReplace.ts',
        find: "import { fieldPlanOf } from './writeHoldsOf.js'",
        replace: "import { compileHoldPlan as fieldPlanOf } from './writeHoldsOf.js'",
      },
    ],
    tests,
  },
  {
    name: 'the printed plan is not closed',
    edits: [
      {
        file: '../src/passes/held.ts',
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
        find: 'if (plan.closed === true) {',
        replace: 'if (false) {',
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
