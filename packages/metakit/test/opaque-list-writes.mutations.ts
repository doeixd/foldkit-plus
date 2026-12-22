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
    edits: [{ file, find: ' && rows.value.length === left.value.length', replace: '' }],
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
]
