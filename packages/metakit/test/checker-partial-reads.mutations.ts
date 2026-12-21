const tests = ['packages/metakit/test/checker-partial-reads.test.ts']

export default [
  {
    name: 'a membership assumed logs no drop',
    edits: [
      {
        file: '../src/abstract/ops.ts',
        find: "      // What is kept is the range of the candidates, not the membership itself.\n      state.drop('unsupported', 'eq.among')\n",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a term unequal to itself is not a contradiction',
    edits: [
      {
        file: '../src/abstract/opsDecide.ts',
        find: "    if (Node.key(args[0]!) === Node.key(args[1]!)) state.markBottom()\n    else state.drop('unsupported', 'eq.is')",
        replace: "    state.drop('unsupported', 'eq.is')",
      },
    ],
    tests,
  },
  {
    name: 'a literal assumed twice is compared by reference',
    edits: [
      {
        file: '../src/abstract/opsDecide.ts',
        find: 'state.eqFacts.has(pk) && Node.apply(Eq.isOp, [state.eqFacts.get(pk), literal]) !== true',
        replace: 'state.eqFacts.has(pk) && state.eqFacts.get(pk) !== literal',
      },
    ],
    tests,
  },
  {
    name: 'a step is checked as though its write could lie under a null field',
    edits: [
      {
        file: '../src/abstract/stepCheck.ts',
        find: '        const value = parentValueAt(parentSegs, writes.slice(0, index), unreadable)\n        return Option.toArray(parentNotNull(value))',
        replace: '        return []',
      },
    ],
    tests,
  },
]
