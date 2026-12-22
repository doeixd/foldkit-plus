/** `pnpm mutate packages/metakit/test/entry-closures.mutations.ts` */
const tests = ['packages/metakit/test/entry-closures.test.ts']

export default [
  {
    name: 'an entry reaches only what it imports itself',
    edits: [
      {
        file: './entry-closures.test.ts',
        find: 'if (!link.external) visit(link.path)',
        replace: 'if (!link.external && path === from) visit(link.path)',
      },
    ],
    tests,
  },
  {
    name: 'every entry is asked about the root’s closure',
    edits: [
      {
        file: './entry-closures.test.ts',
        find: '  visit(from)',
        replace: "  visit('src/index.ts')",
      },
    ],
    tests,
  },
]
