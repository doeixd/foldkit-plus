const tests = ['packages/metakit/test/projection-read-once.test.ts']

export default [
  {
    name: 'inspect the caller again for whole records and lists',
    edits: [
      {
        file: '../src/ops/partial.ts',
        find: 'const value = reads?.reads?.snapshots?.get(given) ?? given',
        replace: 'const value = given',
      },
    ],
    tests,
  },
  {
    name: 'unwrap a nested Option again when checking completeness',
    edits: [
      {
        file: '../src/ops/partial.ts',
        find: 'option === undefined ? Path.readable(value) : option.held',
        replace: 'Path.readable(value)',
      },
    ],
    tests,
  },
  {
    name: 'project a table from the original object descriptors',
    edits: [
      {
        file: '../src/nodeText.ts',
        find: 'walk?.reads?.snapshots?.get(part) ?? part',
        replace: 'part',
      },
    ],
    tests,
  },
  {
    name: 'let the residual literal reread an unchanged sibling',
    edits: [
      {
        file: '../src/nodeText.ts',
        find: "mode === 'literal' && source !== part",
        replace: 'false',
      },
    ],
    tests,
  },
  {
    name: 'forget the payload already read from an Option',
    edits: [
      {
        file: '../src/readOnce.ts',
        find: 'state.reads?.options?.set(value, read)',
        replace: '',
      },
    ],
    tests,
  },
]
