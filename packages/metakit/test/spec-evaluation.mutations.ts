const tests = ['packages/metakit/test/spec-evaluation.test.ts']
const file = './spec/evaluate.ts'

export default [
  {
    name: 'the spec converts the selected row of a computed list a second time',
    edits: [
      {
        file,
        find: "if (list._tag !== 'Path') return answered",
        replace:
          "if (list._tag !== 'Path') return Result.flatMap(answered, row => refusedRead(converted(row), 'row'))",
      },
    ],
    tests,
  },
  {
    name: 'the spec visits a Match fallback before checking the subject',
    edits: [
      {
        file,
        find: "if (typeof subject === 'string') {",
        replace:
          "Option.map(otherwise, each => ask(each))\n        if (typeof subject === 'string') {",
      },
    ],
    tests,
  },
  {
    name: 'the spec declines a fold over a null list',
    edits: [{ file, find: 'if (held === null) return Result.succeed(null)', replace: '' }],
    tests,
  },
]
