const tests = ['packages/metakit/test/projection-read-once.test.ts']

export default [
  {
    name: 'inspect the caller again for whole records and lists',
    edits: [
      {
        file: '../src/ops/heldWhole.ts',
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
        file: '../src/ops/heldWhole.ts',
        find: 'option === undefined ? openedInTerm(value) : option.held',
        replace: 'openedInTerm(value)',
      },
    ],
    tests,
  },
  {
    name: 'project a table from the original object descriptors',
    edits: [
      {
        file: '../src/unheld.ts',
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
        file: '../src/unheld.ts',
        find: "changed || mode === 'literal'",
        replace: 'changed',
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
