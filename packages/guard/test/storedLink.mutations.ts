/**
 * What a rule is judged over, and what its asker is told of it, broken in turn:
 * `pnpm mutate packages/guard/test/storedLink.mutations.ts`.
 */
const server = '../src/serverMembers.ts'
const condition = '../src/condition.ts'
const attach = '../src/attach.ts'
const drizzle = '../../remote-drizzle/src/index.ts'
const remote = '../../remote-server/src/index.ts'
const tests = ['packages/guard/test/storedLink.test.ts']
const shown = ['packages/guard/test/shownLink.test.ts']

export default [
  {
    name: 'a member that was not read is taken for none',
    edits: [
      {
        file: condition,
        find: 'Held.unheld(`${owner}.${key} was not read`)',
        replace: 'Held.of(null)',
      },
    ],
    tests: [...tests, 'packages/guard/test/server.test.ts'],
  },
  {
    name: 'a Drizzle source hides a link in the row it says is stored',
    edits: [
      {
        file: drizzle,
        find: 'StoredRow.read(stored[index]!, judged, unsure[index])',
        replace: 'StoredRow.read(row, judged, unsure[index])',
      },
    ],
    tests,
  },
  {
    name: 'a Drizzle source shows a member asked for a rule alone',
    edits: [
      { file: drizzle, find: 'for (const member of unshown) delete row[member]', replace: '' },
    ],
    tests,
  },
  {
    name: 'a Drizzle source does not say which links its reader cannot tell',
    edits: [
      {
        file: drizzle,
        find: 'if (row[field] === null && targetVisible !== undefined)',
        replace: 'if (false)',
      },
    ],
    tests,
  },
  {
    name: 'a link of the row stored to a hidden row alone is said to be unsure, one that is none not',
    edits: [
      {
        file: drizzle,
        find: 'if (row[field] === null && targetVisible !== undefined)',
        replace: 'if (row[field] === null && targetVisible !== undefined && id !== null)',
      },
    ],
    tests,
  },
  {
    name: 'a memory server does not say which links its reader cannot tell',
    edits: [{ file: remote, find: 'unsureOf(readable, name, row, judged)', replace: '[]' }],
    tests,
  },
  {
    name: 'a memory server takes every link shown as none for unsure',
    edits: [{ file: remote, find: 'readable.everyRowOf?.(target) !== true &&', replace: '' }],
    tests,
  },
  {
    name: '`may` answers a rule that tells a hidden link from none',
    edits: [
      {
        file: server,
        find: ' ||\n            tellsOfHidden(condition, row)',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a refusal gives its words over a link its writer is not shown',
    edits: [
      {
        file: condition,
        find: '(tellsOfHidden(rule.condition, row) ? unexplained(rule) : rule).deny',
        replace: 'rule.deny',
      },
    ],
    tests,
  },
  {
    name: 'a refusal never gives its words',
    edits: [
      {
        file: condition,
        find: '(tellsOfHidden(rule.condition, row) ? unexplained(rule) : rule).deny',
        replace: 'unexplained(rule).deny',
      },
    ],
    tests,
  },
  {
    name: 'a source that does not say what is stored passes validate',
    edits: [{ file: server, find: 'judges === true ||', replace: 'true ||' }],
    tests,
  },
  {
    name: 'a handler’s write is taken over a source that does not say what is stored',
    edits: [
      {
        file: server,
        find: 'if (judges && id !== undefined && source.judges !== true)',
        replace: 'if (false)',
      },
    ],
    tests,
  },
  {
    name: 'a page takes a link shown as none for none',
    edits: [
      {
        file: condition,
        find: 'link => hidesRows(link.target().identity)',
        replace: '() => false',
      },
    ],
    tests: shown,
  },
  {
    name: 'a page takes a row it was not sent for none',
    edits: [
      {
        file: condition,
        find: 'onNone: () =>\n        hidesRows(entity)',
        replace: 'onNone: () =>\n        false',
      },
    ],
    tests: shown,
  },
  {
    name: 'a page takes "nobody points here" for nobody',
    edits: [{ file: condition, find: 'hidesRows(relation.owner)', replace: 'false' }],
    tests: shown,
  },
  {
    name: 'an Entity whose set denies what is not ruled is thought to hide no row',
    edits: [
      {
        file: attach,
        find: "(attachment.unguarded === 'deny' && attachment.row['Read'] === undefined)",
        replace: 'false',
      },
    ],
    tests: shown,
  },
  {
    name: 'any guarded Entity is thought to hide rows',
    edits: [{ file: attach, find: 'Option.exists(attached(ruled), refusesRows)', replace: 'true' }],
    tests: shown,
  },
  {
    name: 'a member a source did not give is taken for none',
    edits: [
      {
        file: '../../remote-server/src/storedRow.ts',
        find: '.filter(member => Object.hasOwn(values, member))\n        .map(member => [member, values[member]] as const),',
        replace: '.map(member => [member, values[member] ?? null] as const),',
      },
    ],
    tests: [...tests, 'packages/remote-server/test/storedRow.test.ts'],
  },
  {
    name: 'a member given as undefined is known to be undefined',
    edits: [
      {
        file: '../../remote-server/src/storedRow.ts',
        find: '.filter(([, value]) => value !== undefined)',
        replace: '',
      },
    ],
    tests: ['packages/remote-server/test/storedRow.test.ts'],
  },
  {
    name: 'a store that leaves nulls out may not say one as undefined',
    edits: [
      {
        file: '../../remote-server/src/storedRow.ts',
        find: '(row[member] ?? null) : null',
        replace: 'row[member] : null',
      },
    ],
    tests: ['packages/remote-server/test/storedRow.test.ts'],
  },
  {
    name: 'a memory server’s missing null is unknown to a rule',
    edits: [{ file: remote, find: 'StoredRow.whole(', replace: 'StoredRow.read(' }],
    tests: ['packages/guard/test/server.test.ts', ...tests],
  },
  {
    name: 'the row stored is the one its links are hidden in',
    edits: [
      {
        file: drizzle,
        find: '  const values = { ...row }\n  for (const field of fields) {',
        replace: '  const values = row\n  for (const field of fields) {',
      },
    ],
    tests,
  },
  {
    name: 'an unlink of a hidden link is refused in its own words',
    edits: [
      {
        file: server,
        find: 'row.unsure(relation) ? unexplained(rule) : rule,',
        replace: 'rule,',
      },
    ],
    tests,
  },
  {
    name: 'a synced edit is refused in words that tell of a hidden link',
    edits: [
      {
        file: '../src/syncMembers.ts',
        find: 'rule => saying(rule, stored),',
        replace: 'rule => rule.deny,',
      },
    ],
    tests,
  },
  {
    name: 'a rule left to the statement is judged without its own link',
    edits: [
      {
        file: server,
        find: 'Row: () => Effect.succeed(Option.some(required(left, deny, principal))),',
        replace: 'Row: () => Effect.succeed(Option.none()),',
      },
    ],
    tests: ['packages/guard/test/storedStatement.test.ts'],
  },
]
