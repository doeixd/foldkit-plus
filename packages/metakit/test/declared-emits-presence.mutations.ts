const probe = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}.ts`, find, replace }],
  tests: ['packages/metakit/test/declared-emits-presence.test.ts'],
})

export default [
  probe(
    'a record forgets which keys its author omitted before the write',
    'ops/eval',
    'const leaves = leavesOf(names, args.slice(1))',
    'const leaves = undefined',
  ),
  probe(
    'a compiled emit drops the explicit null along with the omitted key',
    'compileLower',
    '[field, lower(at, node)] as const',
    '[field, J.value({})] as const',
  ),
]
