const symbols = [
  ['domain/calendarDay.ts', 'metakit/CalendarDay'],
  ['domain/decimal.ts', 'metakit/DecimalScale'],
  ['domain/money.ts', 'metakit/Money'],
] as const
const tests = ['packages/metakit/test/symbol-identity.test.ts']

export default [
  ...symbols.map(([file, key]) => ({
    name: `${key} uses the global symbol registry`,
    edits: [{ file: `../src/${file}`, find: `Symbol('${key}')`, replace: `Symbol.for('${key}')` }],
    tests,
  })),
  {
    name: 'implementation tables lose their metadata across module copies',
    edits: [
      {
        file: '../src/operationImplementations.ts',
        find: "Symbol.for('metakit/operation/implementations')",
        replace: "Symbol('metakit/operation/implementations')",
      },
    ],
    tests,
  },
  {
    name: 'bundle placements cannot find the lift method on a machine',
    edits: [
      {
        file: '../src/machineMake.ts',
        find: "Symbol.for('metakit/Machine.lift')",
        replace: "Symbol('metakit/Machine.lift')",
      },
    ],
    tests,
  },
  {
    name: 'a symbol nested in a plain object is accepted as a literal',
    edits: [
      {
        file: '../src/literalValue.ts',
        find: "['string', 'number', 'boolean'].includes(typeof value)) return value",
        replace: "['string', 'number', 'boolean', 'symbol'].includes(typeof value)) return value",
      },
    ],
    tests,
  },
  {
    name: 'a hand-built literal holding a symbol gets a key',
    edits: [
      {
        file: '../src/nodeKey.ts',
        find: "  if (typeof value === 'symbol') {",
        replace: '  if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'every object gets the same identity number',
    edits: [
      {
        file: '../src/nodeKey.ts',
        find: '    id = nextIdentity',
        replace: '    id = 1',
      },
    ],
    tests,
  },
]
