/**
 * The places a value a term holds is read again, each made to open an `Option` a second time, and the
 * builders that ask whether a part holds nothing in two ways, each made not to:
 *   `pnpm mutate packages/metakit/test/opened-once.mutations.ts`
 */
const tests = ['packages/metakit/test/opened-once.test.ts']

export default [
  {
    name: 'skip the undeclared Option check on a selected field of a converted row',
    edits: [
      {
        file: '../src/pathRead.ts',
        find: "map(forms.positions, form => (form === 'value' ? 'value' : 'exact'))",
        replace: "map(forms.positions, () => 'exact')",
      },
    ],
    tests: ['packages/metakit/test/set-row-option.test.ts'],
  },
  {
    name: 'a field of a record a term made is opened again',
    edits: [
      {
        file: '../src/ops/recGet.ts',
        find: 'return readValue(raw)',
        replace: 'return readValue(Option.isOption(raw) ? Option.getOrNull(raw) : raw)',
      },
    ],
    tests,
  },
  {
    name: 'a path into a row a term made opens what it meets',
    edits: [
      {
        file: '../src/pathRead.ts',
        find: "map(forms.positions, form => (form === 'value' ? 'value' : 'exact'))",
        replace: "map(forms.positions, () => 'storage')",
      },
    ],
    tests,
  },
  {
    name: 'an element is opened before its place opens it',
    edits: [
      {
        file: '../src/pathRead.ts',
        find: "isUndeclared(elementOf(list.ast.value, position)) ? 'value' : 'exact'",
        replace: "isUndeclared(elementOf(list.ast.value, position)) ? 'value' : 'storage'",
      },
    ],
    tests: [...tests, 'packages/metakit/test/found-on-page.test.ts'],
  },
  {
    name: 'an element of a value no Schema declares is read as one of a declared list',
    edits: [
      {
        file: '../src/pathRead.ts',
        find: 'isUndeclared(askPlaceReaders().openedGuideOf(list.ast.value))',
        replace: 'false',
      },
    ],
    tests,
  },
  {
    name: 'an element of a tuple is read without its position',
    edits: [
      {
        file: '../src/ops/eval.ts',
        find: 'enterRow(list, reads, positionIn(checked))',
        replace: 'enterRow(list, reads)',
      },
    ],
    tests,
  },
  {
    name: 'a row found in a list a term made is read as one of a stored list',
    edits: [
      {
        file: '../src/ops/eval.ts',
        find: 'return made ? result : readFoldResult(',
        replace: 'return readFoldResult(',
      },
    ],
    tests,
  },
  {
    name: 'a field a patch of a list a term made wrote is not read',
    edits: [
      {
        file: '../src/ops/eval.ts',
        find: 'read[field] = value',
        replace: 'read[field] = row[field]',
      },
    ],
    tests,
  },
  {
    name: 'a patch of a list a term made is opened whole',
    edits: [
      {
        file: '../src/ops/eval.ts',
        find: '? writtenRead(rows, elements, result, reads)',
        replace: '? enterRead(result, undefined, reads)',
      },
    ],
    tests,
  },
  {
    name: 'what is left reads a row a term made by the forms of its place',
    edits: [
      {
        file: '../src/ops/partial.ts',
        find: 'const positions = isMade ? asMade(path) : path.forms.positions',
        replace: 'const positions = path.forms.positions',
      },
    ],
    tests,
  },
  {
    name: 'a verdict takes a row a term made for a row of storage',
    edits: [
      {
        file: '../src/ops/partialRows.ts',
        find: "Node.RowsOver.$is('List')(rows.over) &&\n        Option.isNone(stored)",
        replace: "Node.$is('Path')(sourceNode) && Option.isNone(stored)",
      },
    ],
    tests,
  },
  {
    name: 'an Option a call gives is left as a literal, which opens it',
    edits: [
      {
        file: '../src/unheld.ts',
        find: 'effectOption(value) === undefined',
        replace: 'value === value',
      },
    ],
    tests,
  },
  {
    name: 'what is left of a call that gives an Option forgets what is known of its arguments',
    edits: [
      {
        file: '../src/ops/residualize.ts',
        find: '            applyKnown(op, known.value, args, env, reads),\n            Node.Call({ op, args: nextArgs }),',
        replace: '            applyKnown(op, known.value, args, env, reads),\n            current,',
      },
    ],
    tests,
  },
  {
    name: 'Rec.get builds a read of a field that holds nothing in two ways',
    edits: [
      {
        file: '../src/ops/recGet.ts',
        find: "    refuseField(record, fieldName, 'Rec.get')\n",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'Arr.at builds a read of an element that holds nothing in two ways',
    edits: [
      {
        file: '../src/ops/arrIndex.ts',
        find: "    refuseElement(term, 'Arr.at', typeof known === 'number' ? known : undefined)\n",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'Arr.has asks for an element that holds nothing in two ways',
    edits: [
      { file: '../src/ops/arr.ts', find: "    refuseElement(list, 'Arr.has')\n", replace: '' },
    ],
    tests,
  },
  {
    name: 'a part an operation gives is not asked about',
    edits: [
      {
        file: '../src/ops/partRead.ts',
        find: '[nodeListAst(nodeOf(whole)), astOf(whole)]',
        replace: '[nodeListAst(nodeOf(whole))]',
      },
    ],
    tests,
  },
  {
    name: 'a row of either of two lists that differ is not asked about',
    edits: [
      {
        file: '../src/ops/partRead.ts',
        find: '[nodeListAst(nodeOf(whole)), astOf(whole)]',
        replace: '[astOf(whole)]',
      },
    ],
    tests,
  },
]
