/**
 * A through table that may link a pair twice taken for one that may not:
 * `pnpm mutate packages/remote-drizzle/test/linkPair.mutations.ts`.
 */
const edit = (name: string, find: string, replace: string, file = '../src/linkPair.ts') => ({
  name,
  edits: [{ file, find, replace }],
  tests: ['packages/remote-drizzle/test/linkPair.test.ts'],
})

export default [
  edit('an index that is not unique counts', 'return unique && where', 'return where'),
  edit('an index over some rows counts', ' && where === undefined', ''),
  edit('an index of an expression counts', ' && names.length === columns.length', ''),
  edit('a key of more columns counts', 'set.every(', 'set.some('),
  edit('a primary key does not count', '...config.primaryKeys, ', ''),
  edit('a unique constraint does not count', ', ...config.uniqueConstraints', ''),
  edit('a unique index does not count', '...keys, ...indexes', '...keys'),
  edit('a unique column does not count', ', ...alone', ''),
  edit('nothing is vouched for', 'if (assumeUnique || ', 'if ('),
  edit(
    'a relation of `bind` is not asked',
    "if (shape.kind === 'manyToMany' && 'through' in shape)",
    "if (false && shape.kind === 'manyToMany' && 'through' in shape)",
    '../src/bind.ts',
  ),
  edit(
    'a relation of `manyToMany` is not asked',
    'holdsLinkPair(`a relation to "${entity.name}"`, options)',
    '',
    '../src/binding.ts',
  ),
]
