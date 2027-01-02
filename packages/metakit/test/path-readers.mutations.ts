const edit = (name: string, find: string, replace: string, file = 'path.ts') => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests: ['packages/metakit/test/path-readers.test.ts'],
})

export default [
  edit('drop the place declaration', '[AstKey]: ast,', '[AstKey]: Option.none(),'),
  edit(
    'lose the last segment',
    '[SegmentsKey]: node.segments,',
    '[SegmentsKey]: node.segments.slice(0, -1),',
  ),
  edit('read an unstamped node', 'if (!isExpr(expr)) throw', 'if (false) throw', 'term.ts'),
  edit(
    'accept a non-path expression',
    'if (!isPath(path)) throw',
    'if (!isExpr(path)) throw',
    'term.ts',
  ),
  edit('expose a bound node after its body', 'element !== undefined && !element.open()', 'false'),
  ...['AstKey', 'SegmentsKey'].map(key =>
    edit(
      `read an unstamped path's ${key}`,
      `assertPath(path)\n  return path[${key}]`,
      `return path[${key}]`,
      key === 'AstKey' ? 'term.ts' : 'path.ts',
    ),
  ),
]
