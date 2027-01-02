/**
 * Write rules over paths, judged in the write's statement, each step broken
 * in turn: `pnpm mutate packages/guard/test/pathWriteRule.mutations.ts`.
 */
const tests = ['packages/guard/test/pathWriteRule.test.ts']
const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})
const drizzle = '../../remote-drizzle/src/index.ts'
const server = '../src/serverMembers.ts'
const condition = '../src/condition.ts'

export default [
  edit(
    'an update is not held to its rule in the statement',
    drizzle,
    '                ...required,\n                ...targets.map(({ exists }) => exists),\n                ...holding,',
    '                ...targets.map(({ exists }) => exists),\n                ...holding,',
  ),
  edit(
    'a delete is not held to its rule in the statement',
    drizzle,
    '          ...required,\n          ...restricted.map',
    '          ...restricted.map',
  ),
  edit(
    'an update its rule refused is told as a miss',
    drizzle,
    '        // Who may write it is refused first, as a guard refuses before all else.\n        yield* refusedBy(id, asIs, required)',
    '',
  ),
  edit(
    'a write is not held to its rule over the rows it leaves',
    server,
    'return { before: requires, after: leaving } satisfies UpdateRequirement',
    'return { before: requires, after: Option.none() } satisfies UpdateRequirement',
  ),
  edit(
    'a writer that cannot judge the rule is wrapped anyway',
    server,
    "if (reaching.length > 0 && writer.requires !== 'before-and-after') {",
    'if (false) {',
  ),
  edit(
    'the memory writer claims to judge rules in its statement',
    '../../remote-server/src/memoryWriter.ts',
    '    preconditions: true,\n',
    "    preconditions: true,\n    requires: 'before-and-after',\n",
  ),
  edit(
    'one row decides a rule that reads another, as false',
    condition,
    '        reachesOther(each.guard)\n          ? each\n',
    '        reachesOther(each.guard)\n          ? never\n',
  ),
  edit(
    'may answers what one row cannot decide, as false',
    condition,
    'Row: () => Option.none(),',
    'Row: () => Option.some(false),',
  ),
  {
    // This file attaches such a rule at load, so the attach test says it.
    name: 'an Update rule may not read another row',
    edits: [
      {
        file: '../src/attach.ts',
        find: "const reachingSurfaces = new Set(['Read', 'Update', 'Delete'])",
        replace: "const reachingSurfaces = new Set(['Read'])",
      },
    ],
    tests: ['packages/guard/test/viewerRule.test.ts'],
  },
]
