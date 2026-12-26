/**
 * A rule that meets one table twice, let through in turn:
 * `pnpm mutate packages/guard/test/selfLink.mutations.ts`.
 */
const drizzle = '../../remote-drizzle/src'
const tests = ['packages/guard/test/selfLink.test.ts']

export default [
  {
    name: 'a condition compiles without asking what it reaches',
    edits: [
      {
        file: `${drizzle}/compile.ts`,
        find: '  checkReaches(node, target, query)\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a source is made of a rule it cannot compile',
    edits: [
      {
        file: `${drizzle}/index.ts`,
        find: '  checkVisible(binding)\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a query is made over a rule it cannot compile',
    edits: [
      {
        file: `${drizzle}/index.ts`,
        find: '  checkVisible(options.entity)\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a table is told by the object that declares it',
    edits: [
      {
        file: `${drizzle}/compile.ts`,
        find: 'met.some(each => sameTable(each, table.table))',
        replace: 'met.includes(table.table)',
      },
    ],
    tests,
  },
  {
    name: 'a link into its own table is told by the object that declares it',
    edits: [
      {
        file: `${drizzle}/target.ts`,
        find: 'sameTable(to.table, target.table)',
        replace: 'to.table === target.table',
      },
    ],
    tests: ['packages/remote-drizzle/test/hiddenLink.test.ts'],
  },
  {
    name: "SQLite's names differ by case",
    edits: [
      {
        file: `${drizzle}/target.ts`,
        find: ': [getTableName(one).toLowerCase(), getTableName(other).toLowerCase()]',
        replace: ': [getTableName(one), getTableName(other)]',
      },
    ],
    tests,
  },
  {
    name: 'a rule is asked over the table it was given beside',
    edits: [
      {
        file: `${drizzle}/index.ts`,
        find: 'checkRule(body, rowsOf(binding, body), name)',
        replace: 'checkRule(body, binding, name)',
      },
    ],
    tests,
  },
  {
    name: 'an inherited Read is not among the rules a source is made of',
    edits: [
      {
        file: '../src/drizzleMembers.ts',
        find: 'reaches.get(name)!.flatMap(each => bodies.get(each) ?? [])',
        replace: 'bodies.get(name) ?? []',
      },
    ],
    tests,
  },
  {
    name: 'a writer is given a rule it cannot hold',
    edits: [
      {
        file: '../src/serverMembers.ts',
        find: 'if (unheld.length > 0) {',
        replace: 'if (false) {',
      },
    ],
    tests,
  },
  {
    name: "a child's Delete rule is not asked",
    edits: [
      {
        file: '../src/serverMembers.ts',
        find: "    ...judging.map(of => ({ of, interaction: 'Delete' as const })),\n",
        replace: '',
      },
    ],
    tests,
  },
]
