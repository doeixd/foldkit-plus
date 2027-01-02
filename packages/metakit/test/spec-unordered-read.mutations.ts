const edit = (name: string, find: string, replace: string, file = './spec/evaluate.ts') => ({
  name,
  edits: [{ file, find, replace }],
  tests: ['packages/metakit/test/spec-unordered-read.test.ts'],
})

export default [
  edit('compare against a null candidate list', 'candidates === null ||', ''),
  edit('skip the only candidate in eq.among', 'candidates.length === 0', 'candidates.length <= 1'),
  edit(
    'let null decide equality before set order',
    'compares && args.some(containsUnordered)',
    'compares && !args.includes(null) && args.some(containsUnordered)',
  ),
  edit(
    'inspect only the outer list for unordered sets',
    'args.some(containsUnordered)',
    'args.some(lacksOrder)',
  ),
  edit(
    'refuse ordinary lists of patterns as unordered sets',
    'return lacksOrder(value) || value.some(containsUnordered)',
    'return true',
    './spec/setOrder.ts',
  ),
]
