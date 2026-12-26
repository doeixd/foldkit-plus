/** Bridge A must detect lost model distinctions even with a correct Journal.
 * The implementation mutations live in tla-conformance.mutations.ts. */
const tests = ['packages/metakit/test/tla-conformance-journal.test.ts']
const file = './tla-conformance-journal.test.ts'

export default [
  {
    name: 'JournalLifecycle drops Verify only at the initial projected source',
    edits: [
      {
        file,
        find: 'const source = sourceOf(from)',
        replace:
          "const source = sourceOf(from)\n      if (action === 'Verify' && source.key === initial.key) continue",
      },
    ],
    tests,
  },
  {
    name: 'JournalLifecycle merges sources before and after tampering',
    edits: [{ file, find: ", state['tampered']", replace: '' }],
    tests,
  },
  {
    name: 'JournalLifecycle loses the negative Verify edges but still visits Verify',
    edits: [
      {
        file,
        find: "const answer = to['said']",
        replace:
          "const answer = to['said']\n      if (action === 'Verify' && answer === 'no') continue",
      },
    ],
    tests,
  },
  {
    name: 'JournalLifecycle reports a refused command instead of a failed head fold',
    edits: [
      {
        file,
        find: 'said: error._tag',
        replace: "said: error instanceof Journal.JournalFoldError ? 'refused' : error._tag",
      },
    ],
    tests,
  },
  {
    name: 'JournalLifecycle mistakes a continuity failure for a conflict',
    edits: [
      {
        file,
        find: 'said: error._tag',
        replace:
          "said: error instanceof Journal.JournalContinuityError ? 'JournalConflictError' : error._tag",
      },
    ],
    tests,
  },
  {
    name: 'JournalLifecycle reports a stale snapshot as a failed fold',
    edits: [
      {
        file,
        find: 'said: error._tag',
        replace:
          "said: error instanceof Journal.JournalConflictError ? 'JournalFoldError' : error._tag",
      },
    ],
    tests,
  },
  {
    name: 'JournalLifecycle mistakes a negative verification for a refused command',
    edits: [
      {
        file,
        find: "Journal.passed(report) ? 'yes' : 'failed verification'",
        replace: "Journal.passed(report) ? 'yes' : 'refused'",
      },
    ],
    tests,
  },
]
