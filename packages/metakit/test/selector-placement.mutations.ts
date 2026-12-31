const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/' + file + '.ts', find, replace }],
  tests: ['packages/metakit/test/selector-placement.test.ts'],
})

export default [
  {
    name: 'discard explicit storage on a sibling defect',
    edits: [
      {
        file: './spec/held.ts',
        find: 'return Cause.hasDies(result.cause) && Exit.isSuccess(parse(ast, original, true))',
        replace: 'return false',
      },
    ],
    tests: ['packages/metakit/test/selector-placement.test.ts'],
  },
  {
    name: 'the independent placement silently drops a selector defect',
    edits: [
      {
        file: './spec/held.ts',
        find: "if (Result.isFailure(selected)) return Result.fail('key selection')",
        replace: 'if (Result.isFailure(selected)) return Result.succeed(Option.none())',
      },
    ],
    tests: ['packages/metakit/test/selector-placement.test.ts'],
  },
  edit(
    'treat a throwing key selector as an excluded key',
    'writeHoldsShape',
    "return new Refusal({ reason: 'failed', at: 'key selection', detail: 'index check threw' })",
    'return false',
  ),
  edit(
    'skip a field when choosing its placement refused',
    'writeHolds',
    'if (Node.isRefusal(plan)) return report(key, plan)',
    'if (Node.isRefusal(plan)) return',
  ),
]
