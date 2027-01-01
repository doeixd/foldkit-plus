const edit = (name: string, find: string, replace: string, file = 'path.ts') => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests: ['packages/metakit/test/path-readers.test.ts'],
})

export default [
  edit(
    'substitute the term result for the path declaration',
    'return path.ast',
    'return path.node.ast',
    'term.ts',
  ),
  edit('lose the marked segments', 'return path.segments', 'return path.node.segments'),
  edit('read an unstamped node', 'if (!isExpr(expr)) throw', 'if (false) throw', 'term.ts'),
  edit(
    'accept a non-path expression',
    'if (!isPath(path)) throw',
    'if (!isExpr(path)) throw',
    'term.ts',
  ),
  edit('expose a bound node after its body', 'element !== undefined && !element.open()', 'false'),
  ...['ast', 'segments'].map(key =>
    edit(
      `read an unstamped path's ${key}`,
      `assertPath(path)\n  return path.${key}`,
      `return path.${key}`,
      key === 'ast' ? 'term.ts' : 'path.ts',
    ),
  ),
]
