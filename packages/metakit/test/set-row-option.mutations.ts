const tests = ['packages/metakit/test/set-row-option.test.ts']

export default [
  {
    name: 'read each converted set member by its storage Schema again',
    edits: [
      {
        file: '../src/ops/operands.ts',
        find: '(isReading(value) && !needsRowRead(path)) || readsMade(path, reads)',
        replace: 'readsMade(path, reads)',
      },
    ],
    tests,
  },
  {
    name: 'lose the held set before the prepared row operator sees it',
    edits: [
      {
        file: '../src/ops/eval.ts',
        find: 'rows ? operand : openedWhole(operand)',
        replace: 'openedWhole(operand)',
      },
    ],
    tests,
  },
  {
    name: 'bind the rows of a set as stored in a fold',
    edits: [
      {
        file: '../src/ops/eval.ts',
        find: 'rowsOpened(over, source, reads)',
        replace: 'readsMade(source, reads)',
      },
    ],
    tests,
  },
  {
    name: 'bind the projected field of a known set as stored',
    edits: [
      {
        file: '../src/ops/partial.ts',
        find: 'Option.isSome(storedRows(held)) || needsRowRead(list)',
        replace: 'true',
      },
    ],
    tests,
  },
  {
    name: 'open a result again when a choice passes a set through',
    edits: [
      {
        file: '../src/ops/partialRows.ts',
        find: 'Option.isSome(stored) ? Option.filter(given, isReading) : Option.none()',
        replace: 'Option.filter(given, isReading)',
      },
    ],
    tests,
  },
]
