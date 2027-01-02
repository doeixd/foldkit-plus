const tests = [
  'packages/metakit/test/read-text-keeps-zero.test.ts',
  'packages/metakit/test/domain-as-read.test.ts',
]
const file = '../src/abstract/domain.ts'

export default [
  {
    name: 'a value is not asked of as it is read',
    edits: [
      {
        file,
        find: 'return Result.isFailure(refused) ? refused : checked',
        replace: 'return checked',
      },
    ],
    tests,
  },
]
