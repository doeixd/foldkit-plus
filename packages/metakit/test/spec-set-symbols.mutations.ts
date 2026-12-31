const edit = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: './spec/setOrder.ts', find, replace }],
  tests: ['packages/metakit/test/spec-set-symbols.test.ts'],
})

export default [
  edit(
    'align indexed symbols by description',
    'b.get(name)',
    'b.get([...b.keys()].find(key => key.description === name.description) ?? name)',
  ),
  edit(
    'merge distinct symbol identities',
    "if (right === undefined) throw new NotSpecified('order of different symbol keys')",
    'if (right === undefined) return 0',
  ),
  edit('ignore an extra symbol', 'a.size !== b.size', 'false'),
  edit('decide by the first differing symbol', 'direction = next', 'return next'),
  edit(
    'compare magnitudes instead of directions',
    'Math.sign(compare(left, right))',
    'compare(left, right)',
  ),
  edit(
    'let a tie erase a direction',
    'if (next === 0) continue',
    'if (next === 0) { direction = 0; continue }',
  ),
]
