/** Where a literal or a list's position would open an Option differently. */
const change = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/ops/${file}.ts`, find, replace }],
  tests: ['packages/metakit/test/residual-nested-option.test.ts'],
})

export default [
  change(
    'an Option no longer holds a row for the pending filter',
    'waits',
    'const rows = listRows(value)',
    'if (Option.isOption(value)) return false\n  const rows = listRows(value)',
  ),
  change(
    'choosing a set makes the fold read an extra position',
    'residualize',
    'addsFoldRead(kept, source)',
    'false',
  ),
  change(
    'the judge drops the source of a chosen set',
    'judge',
    'addsFoldRead(kept, given.path)',
    'false',
  ),
  change(
    'a list passed on forgets which tuple position is read',
    'eval',
    'given.element(row, positionIn(checked))',
    'given.element(row)',
  ),
  change(
    'a conditional list is read by position after choosing its branch',
    'partial',
    'readsRows(op, [path]) !== undefined',
    'false',
  ),
  change(
    'an open index loses the read of a row that cannot be a literal',
    'partial',
    'some(value, row => !fitsLiteral(row))',
    'false',
  ),
  change(
    'an open index keeps even a list of known numbers',
    'partial',
    'some(value, row => !fitsLiteral(row))',
    'true',
  ),
  change(
    'the judge forgets the list a later index still reads',
    'judge',
    'isOpen && losesRowRead(first)',
    'false',
  ),
  change(
    'the judge forgets the conditional that keeps the list whole',
    'judge',
    'addsRowRead(op, first.path)',
    'false',
  ),
  change(
    'a read that gives an Option is written as a literal',
    'residualize',
    'literalOf(value, path)',
    "Node.Lit({ value: unheld(value, reads, 'literal') })",
  ),
]
