/**
 * `pnpm mutate packages/metakit/test/write-doors.mutations.ts` (#915 at
 * `Path.set`): each restores a door that keeps a key its place does not declare.
 */
const tests = [
  'packages/metakit/test/write-doors.test.ts',
  'packages/metakit/test/hold-absence.test.ts',
]

export default [
  {
    name: 'Path.set stores the value as it was written',
    edits: [
      {
        file: '../src/path.ts',
        find: '    const held = Option.isSome(plan)\n',
        replace: '    const held = Option.isSome(plan) && value === undefined\n',
      },
    ],
    tests,
  },
  {
    name: "Path.set runs the held-form plan, not the writer's",
    edits: [
      {
        file: '../src/path.ts',
        find: "import { writePlanOf } from './writeHoldsOf.js'",
        replace: "import { compileHoldPlan as writePlanOf } from './writeHoldsOf.js'",
      },
    ],
    tests,
  },
  {
    name: "Path.set reads the place's own Schema, not the root's, and so no variant's tag",
    edits: [
      {
        file: '../src/path.ts',
        find: '      Option.flatMap(root, ({ ast }) => writePlanOf(ast, path.segments)),\n',
        replace: '      Option.none(),\n',
      },
    ],
    tests,
  },
  {
    name: "the writer's plan keeps a key its struct does not declare",
    edits: [
      {
        file: '../src/writeHolds.ts',
        find: '  if (closed || rest.signatures.length > 0) {\n    for (const key of ownKeys(record)) {',
        replace: '  if (false) {\n    for (const key of ownKeys(record)) {',
      },
    ],
    tests,
  },
]
