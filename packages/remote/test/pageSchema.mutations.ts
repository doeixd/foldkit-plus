/**
 * Query page reads and Maintained values scope their memos by the Selection's
 * Schema (#761): `pnpm mutate packages/remote/test/pageSchema.mutations.ts`.
 */
const tests = ['packages/remote/test/pageSchema.test.ts']

export default [
  {
    name: 'query page memo omits the Selection Schema',
    edits: [
      {
        file: '../src/remote.ts',
        find: '[visible, connection, remote.optimistic.overlays, remote.placed, select.schema]',
        replace: '[visible, connection, remote.optimistic.overlays, remote.placed]',
      },
    ],
    tests,
  },
  {
    name: 'kept page identity map is shared across Selection Schemas',
    edits: [
      {
        file: '../src/remote.ts',
        find: '    const pages = pagesFor(select.schema)\n',
        replace: '    const pages = pagesFor(pagesBySchema)\n',
      },
    ],
    tests,
  },
  {
    name: 'Maintained keptFor omits the Selection Schema',
    edits: [
      {
        file: '../src/maintained/definition.ts',
        find: 'const kept = keptFor(definition, domain, over.selection.schema)',
        replace: 'const kept = keptFor(definition, domain, domain)',
      },
    ],
    tests,
  },
]
