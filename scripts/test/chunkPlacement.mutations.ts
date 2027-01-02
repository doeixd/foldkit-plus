/**
 * Where a module only a lazy route calls lands (`chunkPlacement.test.ts`), broken in turn:
 * `pnpm mutate scripts/test/chunkPlacement.mutations.ts`. The fixture files are read by the
 * build from disk, so the edits are to the test that reads the build.
 */
const tests = ['scripts/test/chunkPlacement.test.ts']

export default [
  {
    name: 'the start page counts only its entry chunk, not the chunks it imports',
    edits: [
      {
        file: './chunkPlacement.test.ts',
        find: 'for (const name of chunk.imports) visit(byName.get(name))',
        replace: 'void byName',
      },
    ],
    tests,
  },
  {
    name: 'the split case is built from the page that imports the mixed module',
    edits: [
      {
        file: './chunkPlacement.test.ts',
        find: "loadedAtStart('splitStart.ts')",
        replace: "loadedAtStart('mixedStart.ts')",
      },
    ],
    tests,
  },
  {
    name: 'the member-read case is built from the pages that destructure',
    edits: [
      {
        file: './chunkPlacement.test.ts',
        find: "loadedAtStart('namespaceStart.ts')",
        replace: "loadedAtStart('destructuredStart.ts')",
      },
    ],
    tests,
  },
  {
    name: 'what the start page loads is read as what it does not',
    edits: [
      {
        file: './chunkPlacement.test.ts',
        find: '.filter(chunk => seen.has(chunk.fileName) === wanted)',
        replace: '.filter(chunk => seen.has(chunk.fileName) !== wanted)',
      },
    ],
    tests,
  },
]
