/** `pnpm mutate packages/metakit/test/path-own-names.mutations.ts`. */
const change = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests: ['packages/metakit/test/path-own-names.test.ts'],
})

export default [
  change(
    'a field shadows an Effect protocol method',
    'path.ts',
    'Object.hasOwn(pathProto, prop)',
    'false',
  ),
  change(
    'a path exposes its segments as metadata',
    'path.ts',
    'return childAt(prop)',
    "return prop === 'segments' ? segments : childAt(prop)",
  ),
  change(
    'a path uses an ordinary string name for inspection',
    'path.ts',
    '[Symbol.toPrimitive]: shown,',
    'toString: shown,',
  ),
  change(
    'a path prints the root for every field',
    'path.ts',
    'return `Path(${format(segmentsOf(this))})`',
    "return 'Path($)'",
  ),
  change(
    'a dynamic field loses the accessor sharing its declaration',
    'path.ts',
    'if (child !== undefined) return child(name)',
    '',
  ),
  change(
    'a keyed list reads the wrong field',
    'ops/arrKeyed.ts',
    'nodeOf(Path.at(each, name))',
    "nodeOf(Path.at(each, 'other'))",
  ),
  change(
    'a removal reads the wrong key',
    'transitionLists.ts',
    'Path.at(each, key)',
    "Path.at(each, 'other')",
  ),
]
