/** `pnpm mutate packages/metakit/test/writes-take-given.mutations.ts`. */
const tests = ['packages/metakit/test/writes-take-given.test.ts']

export default [
  {
    name: 'an upcast stores its input as a term reads it',
    edits: [
      {
        file: '../src/historyMigrate.ts',
        find: 'const rawInput = evalTerm(up.input.node, up.toInputHoldPlan, env, foreign)',
        replace: 'const rawInput = evalNode(up.input.node, env, foreign) as TermGave',
      },
    ],
    tests,
  },
  {
    name: 'a module of its own holds what a term gave',
    edits: [
      {
        file: '../src/aggregatesRun.ts',
        find: '  const value = evalNode(aggregate.contribution.node, row)',
        replace:
          '  const value = holdWrite(evalNode(aggregate.contribution.node, row), NothingStood, undefined, undefined)',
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
