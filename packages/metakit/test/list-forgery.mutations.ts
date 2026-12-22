const tests = ['packages/metakit/test/list-forgery.test.ts']
const src = '../src'

export default [
  {
    name: 'a value that carries the mark is a table',
    edits: [
      {
        file: `${src}/loweredTable.ts`,
        find: 'value is KeyedTable => readerOf(value) !== undefined',
        replace: 'value is KeyedTable => claimsTable(value)',
      },
    ],
    tests,
  },
  {
    name: 'only one of the two marks is a claim',
    edits: [
      {
        file: `${src}/loweredTable.ts`,
        find: '(hasOwn(value, TableId) || hasOwn(value, HeldListId))',
        replace: 'hasOwn(value, TableId)',
      },
    ],
    tests,
  },
  {
    name: 'an answer a caller gives is not asked whether it claims to be a list',
    edits: [
      {
        file: `${src}/logicalDomain.ts`,
        find: '  if (claimsList(value)) return unsupported(at, LIST_NOT_MADE_HERE)\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'an operator over a list does not name the claim',
    edits: [
      {
        file: `${src}/nodeOps.ts`,
        find: '  claimsList(value)\n    ? new Refusal',
        replace: '  false\n    ? new Refusal',
      },
    ],
    tests,
  },
  {
    name: 'a compiled operator over a list does not name the claim',
    edits: [
      {
        file: `${src}/loweredRefusal.ts`,
        find: '  claimsList(value)\n    ? listNotMadeHere(at)',
        replace: '  false\n    ? listNotMadeHere(at)',
      },
    ],
    tests,
  },
  {
    name: 'equality compares a value that claims to be a list',
    edits: [
      { file: `${src}/nodeText.ts`, find: '  if (claimsList(value)) {', replace: '  if (false) {' },
    ],
    tests,
  },
  {
    name: 'compiled equality compares a value that claims to be a list',
    edits: [
      {
        file: `${src}/loweredScreen.ts`,
        find: '  if (claimsList(value)) return listNotMadeHere(at)\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a subclass of a keyed list is one',
    edits: [
      {
        file: `${src}/keyedList.ts`,
        find: '  keyedBrand(value) && isTable(value)',
        replace: '  keyedBrand(value)',
      },
    ],
    tests,
  },
  {
    name: 'a list is made of a table this copy did not make',
    edits: [
      {
        file: `${src}/keyedList.ts`,
        find: '  if (!isTable(table)) throw new Error(`[metakit] refused ${LIST_NOT_MADE_HERE}`)\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a list known in part is stored as the whole one',
    edits: [
      {
        file: `${src}/storedSame.ts`,
        find: '      x.whole === y.whole && // rows known of a longer list are not that list\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a step appends the fields of a value that claims to be a list',
    edits: [
      {
        file: `${src}/transitionLists.ts`,
        find: '  claimsTable(element) // a list this copy did not make is refused by name\n',
        replace: '  false\n',
      },
    ],
    tests,
  },
  {
    name: 'the whole check refuses a list its own class built from other parts, which the lowered check builds again',
    edits: [
      {
        file: `${src}/keyedCopy.ts`,
        find: '    if (!isBuilt(value)) return',
        replace: '    if (!isKeyed(value)) return',
      },
    ],
    tests: ['packages/metakit/test/written-incremental.test.ts'],
  },
]
