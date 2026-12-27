/**
 * What keeps two operations on one entry apart, and the schedule that comes due
 * from either, broken in turn: `pnpm mutate packages/cms-drizzle/test/lifecycle.mutations.ts`.
 */
const file = '../src/index.ts'
const rules = '../../cms/src/lifecycle.ts'
const meeting = ['packages/cms-drizzle/test/meeting.test.ts']
const drafts = ['packages/cms-drizzle/test/drafts.test.ts']
const walk = ['packages/cms-drizzle/test/torture-lifecycle.test.ts']

export default [
  {
    name: 'a version is how many operations made the entry',
    edits: [
      {
        file,
        find: '.set({ ...set, ...stamp })',
        replace:
          '.set({ ...set, ...stamp, version: (stamp.version = String(Number(version) + 1)) })',
      },
      { file, find: 'const { version } = stamp', replace: "const version = (stamp.version = '1')" },
    ],
    tests: walk,
  },
  {
    name: 'an entry is claimed at whatever version it is',
    edits: [
      {
        file,
        find: '.where(and(eq(tables.entries.id, id), eq(tables.entries.version, version)))',
        replace: '.where(eq(tables.entries.id, id))',
      },
    ],
    tests: meeting,
  },
  {
    name: 'an operation is made of whatever version there is',
    edits: [
      {
        file,
        find: 'if (entry.version !== asked.version) return yield* yield* conflictOf(descriptor, entry.id)',
        replace: 'asked = { ...asked, version: entry.version }',
      },
    ],
    tests: walk,
  },
  {
    name: 'a first save is made over an entry that is there',
    edits: [
      {
        file,
        find: '.onConflictDoNothing()',
        replace: '.onConflictDoUpdate({ target: tables.entries.id, set: { label } })',
      },
    ],
    tests: walk,
  },
  {
    name: 'an operation is made though the entry’s state does not offer it',
    edits: [
      {
        file,
        find: 'if (!Cms.offers(facts, now(), served.type).includes(transition))',
        replace: 'if (false)',
      },
    ],
    tests: walk,
  },
  {
    name: 'a schedule that failed leaves the entry’s version where it was',
    edits: [
      {
        file,
        find: "const claimed = yield* claim({ id, version }, 'miss', null)",
        replace: 'const claimed = Option.some(version)',
      },
    ],
    tests: drafts,
  },
  {
    name: 'a due entry somebody changed is marked as failed',
    edits: [
      {
        file,
        find: "failure._tag === 'MutationRefused' && Refusal.isConflict(failure.refusal)",
        replace: 'false',
      },
    ],
    tests: meeting,
  },
  {
    name: 'a schedule takes a time that text does not sort',
    edits: [{ file, find: 'year >= 0 && year <= 9999', replace: 'year >= 0' }],
    tests: drafts,
  },
  {
    name: 'an archived entry offers a discard',
    edits: [
      {
        file: rules,
        find: '  discard: {\n    from: live,',
        replace: "  discard: {\n    from: [...live, 'Archived'],",
      },
    ],
    survives:
      'the server and the walk both read `Cms.rules`; `packages/cms/test/cms.test.ts` holds what it offers',
    tests: walk,
  },
  {
    name: 'the table leaves out what a transition writes',
    edits: [
      {
        file: rules,
        find: "    changes: ['entry', 'draft', 'row', 'revisions'],",
        replace: "    changes: ['entry', 'draft', 'row'],",
      },
    ],
    tests: meeting,
  },
]
