const tests = [
  'packages/metakit/test/read-text-keeps-zero.test.ts',
  'packages/metakit/test/domain-as-read.test.ts',
]
const file = '../src/abstract/domain.ts'

export default [
  {
    name: 'a value is not asked of as a whole read gives it',
    edits: [
      {
        file,
        find: 'return Result.isFailure(admitted) ? admitted : checked',
        replace: 'return checked',
      },
    ],
    tests,
  },
  {
    name: 'a value is not asked of as its fields are read apart',
    edits: [{ file, find: 'if (Result.isFailure(refused)) return refused', replace: '' }],
    tests,
  },
]
