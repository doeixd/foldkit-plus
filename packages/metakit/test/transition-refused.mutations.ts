const tests = ['packages/metakit/test/transition-refused.test.ts']

export default [
  {
    name: 'swaps the input and supplied refusal variants',
    edits: [
      {
        file: '../src/transitionStep.ts',
        find: "          Why.Input(),\n        )\n        if (Option.isSome(refused)) return Result.fail(refused.value)\n        break\n      }\n      case 'Supplied': {\n        const refused = admission(\n          transition.keeps.supplied,\n          transition.accepts.supplied,\n          given,\n          stage,\n          Why.Supplied(),",
        replace:
          "          Why.Supplied(),\n        )\n        if (Option.isSome(refused)) return Result.fail(refused.value)\n        break\n      }\n      case 'Supplied': {\n        const refused = admission(\n          transition.keeps.supplied,\n          transition.accepts.supplied,\n          given,\n          stage,\n          Why.Input(),",
      },
    ],
    tests,
  },
  {
    name: 'reports a refusing guard as a false guard',
    edits: [
      {
        file: '../src/transitionStep.ts',
        find: 'return Option.some(new Refused({ why: Why.GuardRefused({ refusal }) }))',
        replace: 'return Option.some(new Refused({ why: Why.Guard({ answer: false }) }))',
      },
    ],
    tests,
  },
  {
    name: 'returns the last evaluation refusal',
    edits: [
      {
        file: '../src/transitionStep.ts',
        find: 'const refusal = refusals[0]',
        replace: 'const refusal = refusals.at(-1)',
      },
    ],
    tests,
  },
  {
    name: 'reports a null guard as a false guard',
    edits: [
      {
        file: '../src/transitionStep.ts',
        find: 'Why.Guard({ answer: answer ?? null })',
        replace: 'Why.Guard({ answer: answer ?? false })',
      },
    ],
    tests,
  },
  {
    name: 'wraps a nested child refusal as an evaluation refusal',
    edits: [
      {
        file: '../src/transitionStep.ts',
        find: '    if (refusal.cause instanceof Refused) return Result.fail(refusal.cause)\n',
        replace: '',
      },
    ],
    tests,
  },
]
