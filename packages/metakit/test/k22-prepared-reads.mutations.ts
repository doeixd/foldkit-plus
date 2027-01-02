const tests = ['packages/metakit/test/k22-prepared-reads.test.ts']

export default [
  {
    name: 'a prepared path read keeps -0',
    edits: [
      {
        file: '../src/interpreterPrepare.ts',
        find: 'readPath(path, env, reads, rows)',
        replace: 'path.segments.reduce<unknown>((at, s) => Reflect.get(Object(at), s), env)',
      },
    ],
    tests,
  },
  {
    name: 'a prepared Match formats its subject as JSON',
    edits: [
      {
        // Preparation delegates non-text subjects, including BigInt, to the shared arm selector.
        file: '../src/ops/matchArm.ts',
        find: 'detail: `no case names ${formatValue(target)}`,',
        replace: 'detail: `no case names ${JSON.stringify(target)}`,',
      },
    ],
    tests,
  },
]
