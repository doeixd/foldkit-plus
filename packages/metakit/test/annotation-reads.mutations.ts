/** Mutations for `annotation-reads.test.ts`: `pnpm mutate packages/metakit/test/annotation-reads.mutations.ts`. */

const each = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: './support/annotationReads.ts', find, replace }],
  tests: ['packages/metakit/test/annotation-reads.test.ts'],
})

export default [
  {
    name: 'the freeze holds one annotation more than the list says',
    edits: [
      {
        file: '../src/schemaFreeze.ts',
        find: "  '~sentinels',\n",
        replace: "  '~sentinels',\n  'meta',\n",
      },
    ],
    tests: ['packages/metakit/test/annotation-reads.test.ts'],
  },
  each('a key frozen is not on the list', "  'metakit/domain',\n", ''),
  each(
    'a key asked for through what holds the record is not followed',
    'if (key !== undefined) read(file, node, key)',
    '',
  ),
  each('a key free has no reason', "  message: 'text of a refusal',\n", ''),
  each(
    'a use it cannot follow is passed over',
    '  return { keys, unread: [...unread].sort() }',
    '  return { keys, unread: [] }',
  ),
  each(
    'a parameter is not followed',
    'if (parameter !== undefined && ts.isIdentifier(parameter.name)) hold(parameter.name)',
    '',
  ),
  each(
    'what a function gives back is not followed',
    '      if (!givers.has(from)) grown = true\n      givers.add(from)\n',
    '',
  ),
  each(
    'a reader of Effect is passed over',
    '/^resolve/.test(node.name.text)',
    "node.name.text === ''",
  ),
]
