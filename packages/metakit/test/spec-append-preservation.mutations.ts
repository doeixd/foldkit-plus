const tests = ['packages/metakit/test/spec-append-preservation.test.ts']
const file = './spec/evaluate.ts'

export default [
  {
    name: 'read the existing rows as terms on append',
    edits: [
      { file, find: 'positional.has(op.id) || editsOwnList', replace: 'positional.has(op.id)' },
    ],
    tests,
  },
  {
    name: 'retain stored rows even when copying an append elsewhere',
    edits: [
      {
        file,
        find: 'source.bound === undefined &&\n    Equal.equals(source.segments, destination)',
        replace: 'true',
      },
    ],
    tests,
  },
  {
    name: 'place untouched rows as fresh records',
    edits: [
      {
        file,
        find: 'if (editsOwnList) editedList(answered.success, answered.success.length - 1)',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'forget the destination in a selected branch',
    edits: [{ file, find: 'return branch(then, otherwise)', replace: 'return ask(then)' }],
    tests,
  },
]
