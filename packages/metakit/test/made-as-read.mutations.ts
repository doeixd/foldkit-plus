/** Mutations for what a constructor gives of a set (`made-as-read.test.ts`). */
const tests = ['packages/metakit/test/made-as-read.test.ts']
const made = '../src/ops/madeBeside.ts'

export default [
  {
    name: 'a term given for a place that holds a set is kept as it is',
    edits: [{ file: made, find: '|| !holdsSet(ast) ? node', replace: '|| true ? node' }],
    tests,
  },
  {
    name: 'a set is looked for only at the place itself',
    edits: [
      {
        file: made,
        find: "placeGuideOf(place).guide.some(entry => entry._tag === 'Set')",
        replace: "placeGuideOf(place).guide[0]?._tag === 'Set'",
      },
    ],
    tests,
  },
  {
    name: 'a set operation over a list is read a second time',
    edits: [
      {
        file: made,
        find: '    SET_OPS.has(node.op.id) &&\n    isScalarSet(place)',
        replace: '    false',
      },
    ],
    tests,
  },
  {
    name: 'a record made by the Schema of its place is read a second time',
    edits: [{ file: made, find: '|| madeAs(value, ast) ', replace: '' }],
    tests,
  },
  {
    name: 'a list read as a set keeps the order and the repeats it was given',
    edits: [
      {
        file: '../src/placeGuideRead.ts',
        find: ': { each: at(entry.each), finish: inOrder }',
        replace: ': { each: at(entry.each) }',
      },
    ],
    tests,
  },
  {
    name: 'a list a set would reorder is given in the order of the set beside a list of its own',
    edits: [
      {
        file: '../src/placeChoice.ts',
        find: 'isRefusal(also) || !same(read, also)',
        replace: 'isRefusal(also)',
      },
    ],
    tests,
  },
  {
    name: 'a set beside another alternative is told apart as it is stored',
    edits: [
      {
        file: '../src/guideOnce.ts',
        find: 'Check.List({ elements: [], rest: [each], rules: [] })',
        replace: 'Check.Set({ element: each })',
      },
    ],
    tests,
  },
]
