/**
 * Mutation specification for `@doeixd/metakit/fn` combinators.
 * Run with: `pnpm mutate packages/metakit/test/fnCombinators.mutations.ts`
 */
export default [
  {
    name: 'compose drops second function where clauses',
    edits: [
      {
        file: '../src/fnBuild.ts',
        find: 'whereClauses: [...f.whereClauses, ...gWheres],',
        replace: 'whereClauses: [...f.whereClauses],',
      },
    ],
    tests: ['packages/metakit/test/fnCombinators.test.ts'],
  },
  {
    name: 'partial drops whereClauses substitution',
    edits: [
      {
        file: '../src/fnBuild.ts',
        find: `    whereClauses: f.whereClauses.map(w =>
      wrap<ParamValues<Remaining>, boolean | null>(sub(nodeOf(w))),
    ),`,
        replace: '    whereClauses: [],',
      },
    ],
    tests: ['packages/metakit/test/fnCombinators.test.ts'],
  },
  {
    name: 'iterate skips loop iterations',
    edits: [
      {
        file: '../src/fnCombinators.ts',
        find: 'for (let i = 1; i < n; i++) {',
        replace: 'for (let i = 1; i < 1; i++) {',
      },
    ],
    tests: ['packages/metakit/test/fnCombinators.test.ts'],
  },
  {
    name: 'ifElse swaps then and otherwise branches',
    edits: [
      {
        file: '../src/fnCombinators.ts',
        find: 'Node.If({ cond: condition, then: nodeOf(onTrue.body), otherwise: nodeOf(onFalse.body) }),',
        replace:
          'Node.If({ cond: condition, then: nodeOf(onFalse.body), otherwise: nodeOf(onTrue.body) }),',
      },
    ],
    tests: ['packages/metakit/test/fnCombinators.test.ts'],
  },
  {
    name: 'compose drops intermediate obligations (first return/ensures + second param schema)',
    edits: [
      {
        file: '../src/fnBuild.ts',
        find: `    obligations: [
      ...f.obligations,
      ...selfReturnObligation(f, 'compose.first'),
      ...gParamObligations,
      ...gObligations,
    ],`,
        replace: `    obligations: [],`,
      },
    ],
    tests: ['packages/metakit/test/fnCombinators.test.ts'],
  },
  {
    name: 'prove/fn skips intermediate obligations',
    edits: [
      {
        file: '../src/prove/fn.ts',
        find: '    for (const ob of fn.obligations) {',
        replace: '    for (const ob of [] as typeof fn.obligations) {',
      },
    ],
    tests: ['packages/metakit/test/fnCombinators.test.ts'],
  },
]
