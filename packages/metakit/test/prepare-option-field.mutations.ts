const tests = ['packages/metakit/test/prepare-option-field.test.ts']

export default [
  {
    name: 'a prepared path returns the stored Option directly',
    edits: [
      {
        file: '../src/interpreterPrepare.ts',
        find: 'readSegments(env, segments, reads, path, rows)',
        replace: 'segments.reduce<unknown>((at, key) => Reflect.get(Object(at), key), env)',
      },
    ],
    tests,
  },
  {
    name: 'a prepared presence check takes a present zero for absence',
    edits: [
      {
        file: '../src/interpreterPrepare.ts',
        find: 'values[i] = argFns[i]!(env, reads)',
        replace: '{ const value = argFns[i]!(env, reads); values[i] = value === 0 ? null : value }',
      },
    ],
    tests,
  },
  {
    name: 'specialization replaces a known Option read with absence',
    edits: [
      {
        file: '../src/ops/residualize.ts',
        find: "literalOf(unheld(value, reads, 'literal'), path)",
        replace: 'literalOf(null, path)',
      },
    ],
    tests,
  },
]
