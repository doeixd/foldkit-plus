const change = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/ops/eval.ts', find, replace }],
  tests: ['packages/metakit/test/build-reading.test.ts'],
})

export default [
  change('a path trusts an unmade node', 'const checked = askNode(path)', 'const checked = path'),
  change(
    'a genuine literal can pose as a path',
    "if (!Node.$is('Path')(checked)) return Node.illTyped('path', 'a path', checked)",
    '',
  ),
  change(
    'a whole path leaks its internal reading',
    'openedWhole(heldPath(checked, env, reads, rows))',
    'heldPath(checked, env, reads, rows)',
  ),
  change(
    'a rows path converts the list before the operator sees it',
    'heldPath(checked, env, reads, rows)',
    'heldPath(checked, env, reads, false)',
  ),
  change(
    'the subject ignores declared symbols',
    'return shape?.fields?.declared === undefined ? value : compared(value, reads)',
    'return value',
  ),
  change(
    'the subject reads outside the supplied traversal',
    'openedWhole(read(reads))',
    'openedWhole(read(reading()))',
  ),
  change('a copied operator can take readings', "isAuthentic('op', op) &&", ''),
  change(
    'arr.at takes an unopened index',
    "(op.id === 'arr.at' && operand === 0)",
    "op.id === 'arr.at'",
  ),
]
