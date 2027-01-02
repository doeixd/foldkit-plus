/**
 * Faults put back for the drawn links to find: a cascade that stops at the rows
 * pointing at the row named, a delete of a row something restricts, and a second
 * link left pointing at the row that went.
 * `pnpm mutate packages/remote-drizzle/test/torture-links.mutations.ts`.
 */
const tests = ['packages/remote-drizzle/test/torture-links.test.ts']

export default [
  {
    name: 'a new row is not there for its own link',
    edits: [
      {
        file: '../src/index.ts',
        find: '      if (link.value.id === id && idColumn(target) === idColumn(binding)) return []\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a cascade into its own Entity stops at the first rows',
    edits: [
      {
        file: '../src/cascade.ts',
        find: '    if (step.self.length === 0) return base\n',
        replace: '    if (step.self.length >= 0) return base\n',
      },
    ],
    tests,
  },
  {
    name: 'a row something restricts is deleted',
    edits: [
      {
        file: '../src/index.ts',
        find: '          ...restricted.map(({ exists }) => sql`not ${exists}`),\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'only the first link declared cleared is cleared',
    edits: [
      {
        file: '../src/index.ts',
        find: '  const clears = binding.clears ?? []',
        replace: '  const clears = (binding.clears ?? []).slice(0, 1)',
      },
    ],
    tests,
  },
]
