/** Where a fold takes rows out of a tuple, the refusal taken away or widened (`taken-rows.test.ts`). */
const one = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/ops/${file}`, find, replace }],
  tests: ['packages/metakit/test/taken-rows.test.ts'],
})

export default [
  one('a kept row is not asked', 'arr.ts', "    refuseRowsApart(termOf(list), 'Arr.keep')\n", ''),
  one(
    'a found row is not asked',
    'arr.ts',
    "if (value === undefined) refuseRowsApart(termOf(list), 'Arr.find')",
    '',
  ),
  one(
    'a value taken from the row is refused too',
    'arr.ts',
    "if (value === undefined) refuseRowsApart(termOf(list), 'Arr.find')",
    "refuseRowsApart(termOf(list), 'Arr.find')",
  ),
  one(
    'the variable part is not looked at',
    'partRead.ts',
    '[...one.elements, ...one.rest].map(rowText)',
    'one.elements.map(rowText)',
  ),
  one(
    'a position of a tuple no path reads is not asked',
    'arrIndex.ts',
    "if (!Node.$is('Path')(term.node)) refuseRowsApart(term, 'Arr.at')",
    '',
  ),
  one(
    'a position a path reads is refused too',
    'arrIndex.ts',
    "if (!Node.$is('Path')(term.node)) refuseRowsApart(term, 'Arr.at')",
    "refuseRowsApart(term, 'Arr.at')",
  ),
  one(
    'an Option beside what it holds is taken for the same',
    'partRead.ts',
    "${held === row ? '' : '?'}",
    '',
  ),
  one('every tuple is refused', 'partRead.ts', 'row !== first', 'row !== undefined'),
]
