/**
 * The follow-ups of #709 and row 79: one mutation per fix, each reverting it.
 * `pnpm mutate packages/metakit/test/followups-709-partial.mutations.ts`.
 */
const followups = 'packages/metakit/test/followups-709-partial.test.ts'
const lean = 'packages/metakit/test/lean-judge.differential.test.ts'

export default [
  {
    name: 'an aggregate sum adds a value that is not a safe integer',
    edits: [
      {
        file: '../src/aggregatesSql.ts',
        find: 'THEN 1 END), 0) = 1`',
        replace: 'THEN 1 END), 0) = 2`',
      },
    ],
    tests: [followups],
  },
  {
    name: 'an aggregate sum adds a fraction within the safe range',
    edits: [
      {
        file: '../src/aggregatesSql.ts',
        find: '${fraction} OR ${x} NOT BETWEEN',
        replace: '${x} <> ${x} OR ${x} NOT BETWEEN',
      },
    ],
    tests: [followups],
  },
  {
    name: 'an aggregate sum adds an integer past the safe range',
    edits: [
      {
        file: '../src/aggregatesSql.ts',
        find: '${fraction} OR ${x} NOT BETWEEN ${-MAX_SAFE} AND ${MAX_SAFE} THEN 1',
        replace: '${fraction} OR ${x} NOT BETWEEN ${-MAX_SAFE} AND ${MAX_SAFE} AND FALSE THEN 1',
      },
    ],
    tests: [followups],
  },
  {
    name: 'a list is whole whatever its elements hold',
    edits: [
      {
        file: '../src/ops/partial.ts',
        find: '  if (rows !== undefined) return !isPart(value) && listWhole(rows, ast, open, reads)',
        replace:
          '  if (rows !== undefined) return !isPart(value) && elementAsts(ast)(0) !== undefined',
      },
    ],
    tests: [followups],
  },
  {
    name: "a list's elements are judged with no Schema",
    edits: [
      {
        file: '../src/ops/partial.ts',
        find: 'isWhole(read.value, elementAt(index), open, reads)',
        replace: 'isWhole(read.value, Option.none(), open, reads)',
      },
    ],
    tests: [followups],
  },
  {
    name: 'the lean judge takes an open if as refusable',
    edits: [
      { file: '../src/ops/judge.ts', find: 'arms.every(view.cannotRefuse),', replace: 'false,' },
    ],
    tests: [followups, lean],
  },
  {
    name: 'the lean judge takes an open match as refusable',
    edits: [
      {
        file: '../src/ops/judge.ts',
        find: 'cases.every(view.cannotRefuse) &&',
        replace: 'false &&',
      },
    ],
    tests: [followups],
  },
  {
    name: 'the lean judge keeps no kind of an open choice',
    edits: [
      {
        file: '../src/ops/leftover.ts',
        find: 'sameKind(arms.map(kindOfJudged)),',
        replace: 'Option.none(),',
      },
    ],
    tests: [followups],
  },
]
