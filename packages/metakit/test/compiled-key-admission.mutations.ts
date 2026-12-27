const tests = ['packages/metakit/test/compiled-key-admission.test.ts']

export default [
  {
    name: 'trust a structured index compared with itself',
    edits: [
      {
        file: '../src/loweredRows.ts',
        find: 'earlier !== value && isTable(earlier) && index.matches(earlier)',
        replace: 'isTable(earlier) && index.matches(earlier)',
      },
    ],
    tests,
  },
  {
    name: 'trust changed rows of an existing structured index',
    edits: [
      {
        file: '../src/loweredRows.ts',
        find: 'if (!index.admits(changed[at]![1]))',
        replace: 'if (false)',
      },
    ],
    tests,
  },
  {
    name: 'accept every representable structured key at the destination',
    edits: [
      {
        file: '../src/loweredRows.ts',
        find: 'dataAt(field.admission, key) === undefined',
        replace: 'true',
      },
    ],
    tests,
  },
  {
    name: 'reuse an unchanged table with a matching selector but stricter destination',
    edits: [
      {
        file: '../src/loweredRows.ts',
        find: 'if (!held.changed && everyItem(held.rows, index.admits)) return value',
        replace: 'if (!held.changed) return value',
      },
    ],
    tests,
  },
  {
    name: 'print a nonportable structured key as a field key',
    edits: [
      {
        file: '../src/passes/heldPrinted.ts',
        find: "if (Option.isNone(admission)) return refuse('a nonportable Key.by admission check')",
        replace: "if (Option.isNone(admission)) return { _tag: 'Keyed', field }",
      },
    ],
    tests,
  },
]
