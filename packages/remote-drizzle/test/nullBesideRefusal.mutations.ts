/**
 * A refusal decides before a null in what the compiler sends (#992):
 * `pnpm mutate packages/remote-drizzle/test/nullBesideRefusal.mutations.ts` checks
 * that a test fails for every one.
 */
const compiler = '../src/lowering.ts'
const tests = ['packages/remote-drizzle/test/nullBesideRefusal.test.ts']

export default [
  {
    name: 'a call with a null argument is null whatever its other argument would refuse',
    edits: [
      {
        file: compiler,
        find: "  if (!Node.$is('Call')(node) || node.op.id !== 'eq.among') return node\n",
        replace:
          "  if (!Node.$is('Call')(node)) return node\n  if (node.op.nulls === 'strict' && node.args.some(arg => Node.$is('Lit')(arg) && arg.value === null)) return Node.Lit({ value: null })\n  if (node.op.id !== 'eq.among') return node\n",
      },
    ],
    tests,
  },
  {
    name: 'a membership in a list left out is null whatever its needle would refuse',
    edits: [
      { file: compiler, find: "if (Node.$is('Path')(needle)) return list", replace: 'return list' },
    ],
    tests,
  },
  {
    name: 'a membership in a list left out is sent as it is',
    edits: [
      { file: compiler, find: 'return rewrite(residual, absentList)', replace: 'return residual' },
    ],
    tests,
  },
]
