/** Mutation specification for the cross-copy test: a term of another copy of the package is refused. */
const tests = ['packages/metakit/test/cross-copy.test.ts']

export default [
  {
    name: 'cross-copy: a step evaluates the guard of another copy',
    edits: [
      {
        file: '../src/transitionStep.ts',
        find: 'isExpr(when) ? evaluate(when.node, env) : notMadeTerm()',
        replace: 'evaluate(when.node, env)',
      },
    ],
    tests,
  },
  {
    name: 'cross-copy: a step evaluates a written value of another copy',
    edits: [
      {
        file: '../src/transitionStep.ts',
        find: "          if (isExpr(value)) add(computed, valueOf(value.node, 'state'))\n          else add(refusals, notMadeTerm())",
        replace: "          add(computed, valueOf(value.node, 'state'))",
      },
    ],
    tests,
  },
]
