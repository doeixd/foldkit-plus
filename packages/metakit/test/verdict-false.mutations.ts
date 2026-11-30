/**
 * One meaning of `False` (plan §9.3 row 63), broken in turn:
 *   `pnpm mutate packages/metakit/test/verdict-false.mutations.ts`
 */
const own = 'packages/metakit/test/verdict-false.test.ts'
const judge = '../src/ops/judge.ts'
const residual = '../src/residualJudge.ts'
const support = '../src/abstract/support.ts'

const refusalAnswer =
  'return Verdict.False<Node.Refusal>(Node.isRefusal(value) ? Option.some(value) : Option.none())'

export default [
  {
    name: 'the judge answers Unknown for a refusal again',
    edits: [
      {
        file: judge,
        find: refusalAnswer,
        replace:
          "return Node.isRefusal(value) ? Verdict.Unknown('evaluation refused') : Verdict.False()",
      },
    ],
    tests: [
      own,
      'packages/metakit/test/null-strict.test.ts',
      'packages/metakit/test/lean-judge.differential.test.ts',
      'packages/form/test/metakit.test.ts',
    ],
  },
  {
    name: "the judge's False for a refusal drops the witness",
    edits: [
      {
        file: judge,
        find: refusalAnswer,
        replace: 'return Verdict.False<Node.Refusal>(Option.none())',
      },
    ],
    tests: [own, 'packages/metakit/test/null-strict.test.ts'],
  },
  {
    name: 'residualVerdict answers Unknown for a refusal again',
    edits: [
      {
        file: residual,
        find: refusalAnswer,
        replace:
          "return Node.isRefusal(value) ? Verdict.Unknown('evaluation refused') : Verdict.False()",
      },
    ],
    tests: [own],
  },
  {
    name: 'not of Unknown is True',
    edits: [
      {
        file: support,
        find: 'False: () => Verdict.True<never>(),\n    Unknown: unknown => unknown,',
        replace: 'False: () => Verdict.True<never>(),\n    Unknown: () => Verdict.True<never>(),',
      },
    ],
    tests: [own],
  },
  {
    name: 'and of Unknown and False is Unknown',
    edits: [
      {
        file: support,
        find: 'False: no => no,\n        True: () => unknown,',
        replace: 'False: () => unknown,\n        True: () => unknown,',
      },
    ],
    tests: [own],
  },
  {
    name: 'or of Unknown and True is Unknown',
    edits: [
      {
        file: support,
        find: 'True: yes => yes,\n        False: () => unknown,',
        replace: 'True: () => unknown,\n        False: () => unknown,',
      },
    ],
    tests: [own],
  },
]
