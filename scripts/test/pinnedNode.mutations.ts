/** The Node a gate runs on: `pnpm mutate scripts/test/pinnedNode.mutations.ts`. */
const edit = (name: string, find: string, replace: string, file = '../pinned-node.mjs') => ({
  name,
  edits: [{ file, find, replace }],
  tests: ['scripts/test/pinnedNode.test.ts'],
})

export default [
  edit(
    'the rules gate runs on any Node',
    "  onPinnedNode({ name: 'rules', root })\n",
    '',
    '../rules.mjs',
  ),
  edit('another Node goes on', 'pinned === undefined || pinned === running', 'true'),
  edit('the Node pnpm gives is not compared', 'found.version === pinned', 'true'),
  edit(
    'a run begun again loses its arguments',
    '...process.argv.slice(1)',
    'process.argv[1]',
    '../flags.mjs',
  ),
  edit('a run begun again always passes', 'process.exit(done.status ?? 1)', 'process.exit(0)'),
  edit(
    'what a program starts takes the machine’s Node',
    '`${dirname(node)}${delimiter}${process.env.PATH}`',
    '`${dirname(node)}-none${delimiter}${process.env.PATH}`',
  ),
]
