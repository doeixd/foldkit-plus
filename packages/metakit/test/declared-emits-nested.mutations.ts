const tests = ['packages/metakit/test/declared-emits-nested.test.ts']
export default [
  {
    name: 'the step accepts an invalid nested write after checking the next state',
    edits: [
      {
        file: '../src/transitionStep.ts',
        find: 'if (Result.isFailure(checked)) return Result.fail(checked.failure)',
        replace: 'if (Result.isFailure(checked)) break',
      },
    ],
    tests,
  },
  {
    name: 'compiled emit returns only the rows inside the tuple',
    edits: [
      {
        file: '../src/compileLower.ts',
        find: '[field, lower(at, node)] as const',
        replace: '[field, J.index(lower(at, node), J.value(1))] as const',
      },
    ],
    tests,
  },
  {
    name: 'the write skips placement at tuple positions',
    edits: [
      {
        file: '../src/writeHolds.ts',
        find: 'const slot = positional ? elements[at]! : rest',
        replace: 'const slot = rest',
      },
    ],
    tests,
  },
]
