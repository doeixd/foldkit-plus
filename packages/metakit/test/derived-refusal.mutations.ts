const tests = ['packages/metakit/test/derivations.test.ts']

export default [
  {
    name: 'a derived implementation throws the body refusal again',
    edits: [
      {
        file: '../src/operationDerived.ts',
        find: 'if (Node.isRefusal(result.failure.cause)) return result.failure.cause',
        replace: 'if (Node.isRefusal(result.failure.cause)) throw result.failure.cause',
      },
    ],
    tests,
  },
  {
    name: 'a derived implementation passes on only the body phase refusal',
    edits: [
      {
        file: '../src/operationDerived.ts',
        find: 'if (Node.isRefusal(result.failure.cause)) return result.failure.cause',
        replace:
          "if (result.failure.phase === 'body' && Node.isRefusal(result.failure.cause)) return result.failure.cause",
      },
    ],
    tests,
  },
]
