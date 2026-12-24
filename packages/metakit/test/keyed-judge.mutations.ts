// The judge over a partly known keyed list (W12 item 42 (e)).
const partialRows = '../src/ops/partialRows.ts'
const partial = '../src/ops/partial.ts'
const rows = '../src/pathStore.ts'
const folds = '../src/ops/folds.ts'
const evaluate = '../src/ops/eval.ts'

const test = 'packages/metakit/test/keyed-judge.test.ts'

export default [
  {
    name: 'pin eagerly materializes every known row',
    edits: [
      {
        file: partial,
        find: 'if (isPart(value)) return false',
        replace: 'if (isPart(value)) { listRows(value); return false }',
      },
    ],
    tests: [test],
  },
  {
    name: 'an edit turns a list of known rows into a whole list',
    edits: [
      {
        file: '../src/keyedList.ts',
        find: 'keyedOfParts<Row, K, Q>(this, parts)',
        replace:
          'keyedOfParts<Row, K, Q>({ keyField: this.keyField, structured: this.structured, whole: true }, parts)',
      },
    ],
    tests: [test],
  },
  {
    name: 'a partial list whose rows a write changed is stored as the whole list',
    edits: [
      {
        file: '../src/keyedList.ts',
        find: 'keyedFromRows(this, rows as ReadonlyArray<Row>)',
        replace:
          'keyedFromRows({ keyField: this.keyField, structured: this.structured, whole: true }, rows as ReadonlyArray<Row>)',
      },
    ],
    tests: [test],
  },
  {
    name: 'a partial list of another declaration is built again as the whole list',
    edits: [
      {
        file: '../src/writeHolds.ts',
        find: 'if (isPart(value)) {',
        replace: 'if (false) {',
      },
    ],
    tests: [test],
  },
  {
    name: 'a partial list is judged as the whole list',
    edits: [
      {
        file: partialRows,
        find: 'const { elements, whole } = held.value',
        replace: 'const elements = held.value.elements, whole = true',
      },
    ],
    tests: [test],
  },
  {
    name: 'a pinned row the list lacks is read as no row',
    edits: [
      {
        file: partialRows,
        find: 'if (Option.exists(pinned, ({ row }) => Option.isNone(row))) return keptOpen()',
        replace: '',
      },
    ],
    tests: [test],
  },
  {
    name: 'a negated pin is read as a pinned row',
    edits: [
      {
        file: partialRows,
        find: 'if (Option.exists(pinned, ({ pin }) => pin.negated)) return keptOpen()',
        replace: '',
      },
    ],
    tests: [test],
  },
  {
    name: 'the pin is not read over a partial list',
    edits: [
      {
        file: folds,
        find: 'foreign, fromPinned === selecting',
        replace: 'foreign, false',
      },
    ],
    tests: [test],
  },
  {
    name: 'a fold pinned by another field is read as pinned',
    edits: [
      {
        file: rows,
        find: 'pin.field !== list.keyField',
        replace: 'false',
      },
    ],
    tests: ['packages/metakit/test/keyed-reads.test.ts', test],
    survives:
      'every probe of the pin tests the key field; a pin of another field is not constructible with `Arr.keyed`',
  },
  {
    name: 'a partial list is a known value where it is read whole',
    edits: [
      {
        file: partial,
        find: 'if (isPart(value)) return false',
        replace: '',
      },
    ],
    tests: [test],
  },
  {
    name: 'a row of a partial list is read by its index among the known rows',
    edits: [
      {
        file: partial,
        find: 'if (isPart(current)) return Option.none()',
        replace: '',
      },
    ],
    tests: [test],
  },
  {
    name: 'evaluation reads a partial list as the list it is read as',
    edits: [
      {
        file: evaluate,
        find: '  return isPart(leaf) ? partialList() : readValue(leaf)',
        replace: '  return readValue(leaf)',
      },
    ],
    tests: [test, 'packages/metakit/test/partial-ingress.test.ts'],
  },
  {
    name: 'evaluation indexes a partial list',
    edits: [
      {
        file: evaluate,
        find: 'return isPart(value) ? partialList() : Option.getOrNull(rowAtSegment(value, segment))',
        replace: 'return Option.getOrNull(rowAtSegment(value, segment))',
      },
    ],
    tests: [test, 'packages/metakit/test/partial-ingress.test.ts'],
  },
  {
    name: 'the list Schema admits a partial list',
    edits: [{ file: '../src/keyedParse.ts', find: '!input.whole ||', replace: '' }],
    tests: [test],
  },
] as const
