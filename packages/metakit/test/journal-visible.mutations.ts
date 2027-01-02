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
    name: 'rebase keeps the kept values of the state before',
    edits: [
      {
        file: '../src/journalVisibleCore.ts',
        find: 'const next = bindBase(int.specs, int.plansByArm, nextBase, foreign, int)',
        replace: 'const next = int',
      },
    ],
    tests,
  },
  {
    name: 'advanceDerived skips Kept re-initialization after Evaluate',
    edits: [
      {
        file: '../src/journalVisibleCore.ts',
        find: `    if (\n      b !== undefined &&\n      !updatedViaRows &&\n      (ranEvaluate || !Option.exists(wrote, all => !writesOverlap(all, b.sourcePath)))\n    ) {`,
        replace: `    if (false) {`,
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
    const { int, derived } = underTable(visible, foreign)
    return wrap({ ...visible, derived, rejected: EMPTY }, int)
  }`,
        replace: `  if (true || remaining.length === visible.pending.length) {
    const { int, derived } = underTable(visible, foreign)
    return wrap({ ...visible, derived, rejected: EMPTY }, int)
  }`,
      },
    ],
    tests,
  },
]
