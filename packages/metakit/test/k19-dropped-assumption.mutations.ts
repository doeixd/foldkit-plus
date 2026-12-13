const tests = [
  'packages/metakit/test/k19-dropped-assumption.test.ts',
  'packages/metakit/test/nested-fold-readers.test.ts',
]

export default [
  {
    name: 'a rule that holds only of the parsed value is no premise and leaves no record',
    edits: [
      {
        file: '../src/abstract/stepCheck.ts',
        find: '...unread.filter(Expr.isProjectedRead).map(check =>',
        replace: '...unread.filter(() => false).map(check =>',
      },
    ],
    tests,
  },
  {
    name: 'a refutation past a dropped assumption stays False',
    edits: [
      {
        file: '../src/abstract/stepCheck.ts',
        find: 'return first === undefined || !Verdict.isFalse(verdict)',
        replace: 'return true',
      },
    ],
    tests,
  },
  {
    name: 'a list fold assumed is dropped without a record',
    edits: [
      {
        file: '../src/abstract/facts.ts',
        find: "    Rows: ({ fold: { id: fold } }) => this.drop('unsupported', `rows.${fold}`),\n  })\n}\n\n/** Record that `node` evaluates to false",
        replace: '    Rows: () => {},\n  })\n}\n\n/** Record that `node` evaluates to false',
      },
    ],
    tests,
  },
  {
    name: 'a clone keeps a drop log of its own',
    edits: [
      {
        file: '../src/abstract/state.ts',
        find: 'this.dropped = from.dropped',
        replace: 'this.dropped = []',
      },
    ],
    tests,
  },
  {
    name: 'text order assumed is dropped without a record',
    edits: [
      {
        file: '../src/abstract/opsRows.ts',
        find: "  assume: (_, state) => state.drop('unsupported', op.id),\n  refute: (_, state) => state.drop('unsupported', op.id),\n})",
        replace: '  assume: () => {},\n  refute: () => {},\n})',
      },
    ],
    tests,
  },
]
