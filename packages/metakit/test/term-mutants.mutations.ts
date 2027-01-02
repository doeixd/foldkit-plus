const tests = ['packages/metakit/test/term-mutants.test.ts']
const emit = '../src/mutantEmit.ts'

export default [
  {
    name: 'deduplicate swapped arms by path alone',
    edits: ['root', 'definition'].map(node => ({
      file: '../src/mutantExpr.ts',
      find: 'Node.termKey(' + node + ')',
      replace: 'Node.key(' + node + ')',
    })),
    tests,
  },
  ...['Node.termKey(when)', 'Node.termKey(nodeOf(w.value))', 'onSome: Node.termKey'].map(find => ({
    name: 'ignore transition read at ' + find,
    edits: [{ file: '../src/mutantTransition.ts', find, replace: find.replace('termKey', 'key') }],
    tests,
  })),
  ...['onSome: termKey', 'termKey(node)'].map(find => ({
    name: 'ignore emit read at ' + find,
    edits: [
      {
        file: emit,
        find: "import { termKey } from './nodeKey.js'",
        replace: "import { key, termKey } from './nodeKey.js'",
      },
      { file: emit, find, replace: find.replace('termKey', 'key') },
    ],
    tests,
  })),
  {
    name: 'replace cases by path alone',
    edits: [
      {
        file: '../src/mutantCases.ts',
        find: 'Node.sameTerm(at, from)',
        replace: 'Node.key(at) === Node.key(from)',
      },
    ],
    tests,
  },
  {
    name: 'certify equal paths despite distinct reads',
    edits: [
      {
        file: '../src/mutantEquivalence.ts',
        find: 'Node.sameTerm(e1, e2)',
        replace: 'Node.key(e1) === Node.key(e2)',
      },
    ],
    tests,
  },
  {
    name: 'skip the identical read proof',
    edits: [
      { file: '../src/mutantEquivalence.ts', find: 'Node.sameTerm(e1, e2)', replace: 'false' },
    ],
    tests,
  },
]
