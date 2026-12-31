const edit = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: './spec/setOrder.ts', find, replace }],
  tests: ['packages/metakit/test/spec-set-symbols.test.ts'],
})

export default [
  edit('drop distinct opaque attachments', 'if (a.value === b.value) return 0', 'return 0'),
  {
    name: 'lose the prototype of an attached record',
    edits: [
      {
        file: './spec/held.ts',
        find: 'if (proto === null) Object.setPrototypeOf(record, null)',
        replace: '',
      },
    ],
    tests: ['packages/metakit/test/spec-set-symbols.test.ts'],
  },
  edit('order a set by undeclared attachments', '!all && attached.has(value)', 'false'),
  edit(
    'discard unequal attachments on a logical tie',
    'compare(storedKey(prior.value), storedKey(value)) !== 0',
    'false',
  ),
  {
    name: 'the first declared symbol decides set order',
    edits: [
      {
        file: '../src/nodeOrder.ts',
        find: 'if (part !== 0) order = part',
        replace: 'if (part !== 0) return part',
      },
    ],
    tests: ['packages/metakit/test/spec-set-symbols.test.ts'],
  },
  edit(
    'align indexed symbols by description',
    'b.get(name)',
    'b.get([...b.keys()].find(key => key.description === name.description) ?? name)',
  ),
  edit(
    'merge distinct symbol identities',
    'if (right === undefined) throw new Incomparable()',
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
