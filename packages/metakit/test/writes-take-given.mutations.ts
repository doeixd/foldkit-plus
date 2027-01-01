/** `pnpm mutate packages/metakit/test/writes-take-given.mutations.ts`. */
const tests = ['packages/metakit/test/writes-take-given.test.ts']

export default [
  {
    name: 'an upcast stores its input as a term reads it',
    edits: [
      {
        file: '../src/historyMigrate.ts',
        find: 'const rawInput = evalTerm(nodeOf(up.input), up.toInputHoldPlan, env, foreign)',
        replace: 'const rawInput = evalNode(nodeOf(up.input), env, foreign) as TermGave',
      },
    ],
    tests,
  },
  {
    name: 'a module of its own holds what a term gave',
    edits: [
      {
        file: '../src/aggregatesRun.ts',
        find: '  const value = evalNode(nodeOf(aggregate.contribution), row)',
        replace:
          '  const value = holdWrite(evalNode(nodeOf(aggregate.contribution), row), NothingStood, undefined, undefined)',
      },
      {
        file: '../src/aggregatesRun.ts',
        find: "import { evalNode } from './ops/eval.js'\n",
        replace:
          "import { evalNode } from './ops/eval.js'\nimport { holdWrite } from './writeHoldRun.js'\nimport { NothingStood } from './placeBefore.js'\n",
      },
    ],
    tests,
  },
]
