/** Mutations of what `Transition.opaque` finds its body changed inside a list. */
const file = '../src/transitionOpaque.ts'
const tests = ['packages/metakit/test/opaque-list-writes.test.ts']

export default [
  {
    name: 'a list is compared whole, never by its rows',
    edits: [
      {
        file,
        find: 'const left = rowsOf(after)',
        replace: 'const left = Option.none<ReadonlyArray<unknown>>()',
      },
    ],
    tests,
  },
  {
    name: 'a list of another length is compared by the rows it had',
    edits: [{ file, find: '    rows.value.length === left.value.length &&\n', replace: '' }],
    tests,
  },
  {
    name: 'a row the body changed is not looked into',
    edits: [
      {
        file,
        find: '      if (Option.isSome(stray)) return stray\n    }\n    return Option.none()\n  }\n  if (!isPlainObject',
        replace: '    }\n    return Option.none()\n  }\n  if (!isPlainObject',
      },
    ],
    tests,
  },
  {
    name: 'an array given back as a keyed list is one list',
    edits: [{ file, find: '    : !isHeldList(after)', replace: '    : true' }],
    tests,
  },
  {
    name: 'a keyed list given back as an array is one list',
    edits: [
      {
        file,
        find: '    ? isHeldList(after) &&',
        replace: '    ? !isHeldList(after) ||\n      isHeldList(after) &&',
      },
    ],
    tests,
  },
  {
    name: 'a list given back under another key is one list',
    edits: [{ file, find: '      before.keyField === after.keyField &&\n', replace: '' }],
    tests,
  },
  {
    name: 'a key of several fields is one with a field of its name',
    edits: [
      {
        file,
        find: '      (before.structured === undefined) === (after.structured === undefined) &&\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a list given back known in part is one list',
    edits: [{ file, find: '      before.whole === after.whole', replace: '      true' }],
    tests,
  },
]
