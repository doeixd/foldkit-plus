/**
 * Mutation spec for MetaKit Journal Phase 2 VisibleModel:
 * `pnpm mutate packages/metakit/test/journal-visible.mutations.ts`.
 */
const tests = ['packages/metakit/test/journal-visible.test.ts']

export default [
  {
    name: 'enqueue skips DuplicateIntentError check',
    edits: [
      {
        file: '../src/journalVisibleCore.ts',
        find: `  if (visible.pending.some(p => p.id === intent.id)) {`,
        replace: `  if (false && visible.pending.some(p => p.id === intent.id)) {`,
      },
    ],
    tests,
  },
  {
    name: 'stepOne skips client-mode arm filtering',
    edits: [
      {
        file: '../src/journalVisibleCore.ts',
        find: `  if (mode === 'client' && !isClientArm(tr)) {`,
        replace: `  if (false && mode === 'client' && !isClientArm(tr)) {`,
      },
    ],
    tests,
  },
  {
    name: 'stepOne drops Unobservable fallback for Schema.Redacted writes',
    edits: [
      {
        file: '../src/journalVisibleCore.ts',
        find: `  if (why._tag === 'Unobservable') {`,
        replace: `  if (false && why._tag === 'Unobservable') {`,
      },
    ],
    tests,
  },
  {
    name: 'advanceDerived skips Kept re-initialization after Evaluate',
    edits: [
      {
        file: '../src/journalVisibleCore.ts',
        find: `      if (ranEvaluate || (isTerm && writesOverlap(writes, b.sourcePath))) {`,
        replace: `      if (false && (ranEvaluate || (isTerm && writesOverlap(writes, b.sourcePath)))) {`,
      },
    ],
    tests,
  },
  {
    name: 'drop returns visible without re-folding remaining intents',
    edits: [
      {
        file: '../src/journalVisibleCore.ts',
        find: `  if (remaining.length === visible.pending.length) {
    return wrap({ ...visible, rejected: EMPTY }, int)
  }`,
        replace: `  if (true || remaining.length === visible.pending.length) {
    return wrap({ ...visible, rejected: EMPTY }, int)
  }`,
      },
    ],
    tests,
  },
]
