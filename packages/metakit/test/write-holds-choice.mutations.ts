const tests = ['packages/metakit/test/write-holds-choice.test.ts']
const choice = '../src/storeChoice.ts'
const plans = '../src/writeHoldsOf.ts'

export default [
  {
    name: 'a changed alternative keeps the partial read of the original row',
    edits: [
      {
        file: choice,
        find: 'previous !== undefined && stored === value',
        replace: 'previous !== undefined',
      },
    ],
    tests,
  },
  {
    name: 'a list one alternative holds already is stored as another',
    edits: [
      {
        file: choice,
        find: 'if (kept(value, isHeldHere))',
        replace: 'if (false)',
      },
    ],
    tests,
  },
  {
    name: 'a member that takes any value keeps a list another holds by key',
    edits: [
      {
        file: choice,
        find: '!any && admits(value)',
        replace: 'admits(value)',
      },
    ],
    tests,
  },
  {
    name: 'the first form a place can read is stored, whatever it reads as',
    edits: [
      { file: choice, find: 'if (same(read, meant)) return stored', replace: 'return stored' },
    ],
    tests,
  },
  {
    name: 'a set beside a list is stored by its shape',
    edits: [{ file: plans, find: '(listsApart || recordsApart ||', replace: '(recordsApart ||' }],
    tests,
  },
  {
    name: 'two records with no tag are stored by their shape',
    edits: [{ file: plans, find: '(listsApart || recordsApart ||', replace: '(listsApart ||' }],
    tests,
  },
  {
    name: 'every union asks the read',
    edits: [
      {
        file: plans,
        find: '(listsApart || recordsApart || (hasOpenMember && lists.size + structs.length > 0))',
        replace: 'true',
      },
    ],
    tests,
  },
]
