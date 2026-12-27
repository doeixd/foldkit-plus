/** Mutations of what a page is told of a class and of a union's members. */
const change = (name: string, find: string, replace: string, file = 'placeGuideData.ts') => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests: ['page-union-choice', 'place-guide-data', 'place-reading'].map(
    test => `packages/metakit/test/${test}.test.ts`,
  ),
})

export default [
  change(
    'a class is read by its fields and never asked',
    'return parts.instance ? { ...entry, admits: asks.member(member) } : entry',
    'return entry',
  ),
  change('a refused choice names no member', 'names: members.map(memberName),', ''),
  change(
    'a key only a function tells apart is taken for any key',
    '              untold = KEYS\n',
    '',
  ),
  {
    ...change(
      'a page is asked only what its data can say',
      'Option.getOrElse(portableCheck(exactly(ast)), () => dataCheckOf(Schema.make(ast)))',
      'dataCheckOf(Schema.make(ast))',
    ),
    survives: 'a check that holds no function is the same data by either way',
  },
  change(
    'a signature read apart from the first is read as the first',
    'const ref = byText.get(text) ?? refOf(type)',
    'const ref = [...byText.values()][0] ?? refOf(type)',
  ),
  change(
    'a page opens a value a write passes on',
    'place => readTextOf(inOption(place)) === readTextOf(mine)',
    '() => false',
    'compileGiven.ts',
  ),
  change(
    'whether a record is there reads all of it',
    "if (into === 'presence')",
    'if (false)',
    'compileGiven.ts',
  ),
]
