const change = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/' + file + '.ts', find, replace }],
  tests: ['packages/metakit/test/list-destinations.test.ts'],
})

export default [
  change(
    'skip empty array plans at a destination',
    'writeHoldsOf',
    "if (context === 'held') return Option.none()",
    'return Option.none()',
  ),
  change(
    'trust an explicit index as a field index',
    'writeHolds',
    'const source = listRows(value)',
    'const source = isTable(value) ? undefined : listRows(value)',
  ),
  change(
    'store an unchanged table at a set with element holds',
    'writeHolds',
    'setHold(next === items ? source : next, previous)',
    'setHold(next === items ? value : next, previous)',
  ),
  change(
    'store a table at a set without element holds',
    'writeHolds',
    'return setHold(source, previous)',
    'return setHold(value, previous)',
  ),
  change(
    'skip projection on a page array',
    'loweredHold',
    'const rows = rowsToHold(value)',
    'const rows = isArray(value) ? value : undefined',
  ),
  change(
    'a page patch treats an undeclared list as an option',
    'compileRows',
    'if (!spec.isOptField) return raw',
    '',
  ),
  change(
    'a patch leaves an Option that reads as the value',
    'ops/folds',
    'effectOption(held) === undefined &&',
    '',
  ),
]
