/**
 * A rule that follows an Entity back to its own table, read wrongly, and a rule
 * that cannot be compiled, let through:
 * `pnpm mutate packages/guard/test/selfLink.mutations.ts`.
 */
const drizzle = '../../remote-drizzle/src'
const tests = ['packages/guard/test/selfLink.test.ts']

export default [
  {
    name: 'a source is made of a rule it cannot compile',
    edits: [
      {
        file: `${drizzle}/index.ts`,
        find: '  checkVisible(binding, binding.visible)\n',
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
        find: '  checkVisible(options.entity, options.entity.visible)\n',
        replace: '',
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
  {
    name: 'every table opened has one name',
    edits: [
      {
        file: `${drizzle}/target.ts`,
        find: '(from.depth ?? 0) + 1',
        replace: '1',
      },
    ],
    tests,
  },
  {
    name: 'a column of a table opened keeps its own name',
    edits: [
      {
        file: `${drizzle}/target.ts`,
        find: 'column => aliasedTableColumn(column, name)',
        replace: 'column => column',
      },
    ],
    tests,
  },
  {
    name: 'a link of a table opened keeps its own name',
    edits: [
      {
        file: `${drizzle}/target.ts`,
        find: 'field: aliasedTableColumn(relation.field, name)',
        replace: 'field: relation.field',
      },
    ],
    tests,
  },
  {
    name: 'a child is asked its rule over the rows of its parent',
    edits: [
      {
        file: `${drizzle}/index.ts`,
        find: 'body.entity.name === binding.name',
        replace: 'body.entity.name !== undefined',
      },
    ],
    tests,
  },
  {
    name: 'an inherited Read is asked over the rows that inherit it',
    edits: [
      {
        file: '../src/drizzleMembers.ts',
        find: 'rulesOver(target, inheritedOn(name, binding, relation).entity)',
        replace: 'rulesOver(target, binding)',
      },
    ],
    tests,
  },
  {
    name: 'an inherited Read is not among the rules a source is made of',
    edits: [
      {
        file: '../src/drizzleMembers.ts',
        find: '      .flatMap(({ target, relation }) =>',
        replace: '      .slice(0, 0)\n      .flatMap(({ target, relation }) =>',
      },
    ],
    tests,
  },
]
