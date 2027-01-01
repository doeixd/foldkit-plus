/** Mutation specification for the cross-copy test: a term of another copy of the package is refused. */
const tests = ['packages/metakit/test/cross-copy.test.ts']

export default [
  {
    name: 'cross-copy: artifact readers throw before returning an Effect',
    edits: [
      {
        file: '../src/artifactRequest.ts',
        find: "if (!isExpr(expr)) return Effect.die(unmadePart('expr', 'an expression'))",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'cross-copy: a transition is built of the guard of another copy',
    edits: [
      {
        file: '../src/transitionRecorded.ts',
        find: 'const when = ownTerm(parts.when)',
        replace: 'const when = parts.when',
      },
    ],
    tests,
  },
  {
    name: 'cross-copy: a transition is built of a written value of another copy',
    edits: [
      {
        file: '../src/transitionRecorded.ts',
        find: 'value: ownTerm(value),',
        replace: 'value,',
      },
    ],
    tests,
  },
]
