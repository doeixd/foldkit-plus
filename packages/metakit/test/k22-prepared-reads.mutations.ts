const tests = ['packages/metakit/test/k22-prepared-reads.test.ts']

export default [
  {
    name: 'a prepared path read keeps -0',
    edits: [
      {
        file: '../src/interpreterPrepare.ts',
        find: 'return env => readHeld(readSegment(env, s0))',
        replace: 'return env => readSegment(env, s0)',
      },
    ],
    tests,
  },
  {
    name: 'a prepared Match formats its subject as JSON',
    edits: [
      {
        file: '../src/interpreterPrepare.ts',
        find: 'detail: `no case names ${formatValue(target)}`,',
        replace: 'detail: `no case names ${JSON.stringify(target)}`,',
      },
    ],
    tests,
  },
]
