const judge = '../src/ops/judge.ts'
const tests = ['packages/metakit/test/can-ill-typed-guard.test.ts']

export default [
  {
    name: 'a guard that is not a boolean is False without its refusal',
    edits: [
      {
        file: judge,
        find: "if (typeof value === 'boolean' || value === null || value === undefined)",
        replace: 'if (!Node.isRefusal(value))',
      },
    ],
    tests,
  },
  {
    name: 'two folds reading the same path are one term',
    edits: [
      {
        file: '../src/ops/leftover.ts',
        find: 'Node.key(left.path) === Node.key(right.path)',
        replace:
          'left.path.segments.length === right.path.segments.length && left.path.segments.every((segment, at) => segment === right.path!.segments[at])',
      },
    ],
    tests,
    survives:
      'No judged shape reaches it: a read bound by a fold is judged Unknown before two of them are compared (probed over every/any nests with eq, not, lte, lt), so the old comparison gives the same verdicts. The change is for agreement with residualize.',
  },
]
