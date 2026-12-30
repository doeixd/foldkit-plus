const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests: [
    'packages/metakit/test/unordered-set-read.test.ts',
    'packages/metakit/test/set-no-order.test.ts',
  ],
})

export default [
  edit(
    'trust an insertion order when no comparator ran',
    'nodeOrder',
    'noteUnordered(sorted)',
    'void sorted',
  ),
  edit(
    'screen only the outermost member',
    'nodeOrder',
    'if (lacksOrder(part, seen, shape)) return true',
    'void part',
  ),
  edit(
    'inspect the member again outside the declared read',
    'nodeOrder',
    'lacksOrder(member, (seen ??= marks()), shape)',
    'lacksOrder(member, (seen ??= marks()))',
  ),
  edit('forget set order on the comparison snapshot', 'copyWalk', 'noteUnordered(out)', 'void out'),
  edit(
    'carry an unordered set across a storage read',
    'logicalWalk',
    '(list && unorderedList(value)) ||',
    '',
  ),
  edit(
    'allow comparison of a set by insertion order on the page',
    'loweredScreen',
    'if (unorderedList(value))',
    'if (false)',
  ),
  edit(
    'allow comparison of a set by insertion order in evaluation',
    'nodeText',
    'if (order) return order',
    'void order',
  ),
  edit(
    'report an unordered key as a scalar type error',
    'logicalDomain',
    'if (unordered) return unordered',
    'void unordered',
  ),
]
