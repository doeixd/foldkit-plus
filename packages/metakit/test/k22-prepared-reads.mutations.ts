const tests = ['packages/metakit/test/k22-prepared-reads.test.ts']

export default [
  {
    name: 'a prepared path read keeps -0',
    edits: [
      {
        file: '../src/interpreterPrepare.ts',
        find: 'const read: CompiledFn = (env, reads) => readSegments(env, segments, reads, forms, rows)',
        replace:
          'const read = (env: unknown) => segments.reduce<unknown>((at, s) => Reflect.get(Object(at), s), env)',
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
