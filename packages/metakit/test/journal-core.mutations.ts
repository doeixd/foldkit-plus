/**
 * Mutation spec for MetaKit Journal Phase 1 core modules:
 * `pnpm mutate packages/metakit/test/journal-core.mutations.ts`.
 */
const tests = ['packages/metakit/test/journal-core.test.ts']

export default [
  {
    name: 'validateIdentifier skips path traversal check',
    edits: [
      {
        file: '../src/journalTypes.ts',
        find: `  if (name === '.' || name.includes('/') || name.includes('\\\\') || name.includes('..')) {`,
        replace: `  if (false) {`,
      },
    ],
    tests,
  },
  {
    name: 'validateIdentifier skips reserved prototype key check',
    edits: [
      {
        file: '../src/journalTypes.ts',
        find: `  if (FORBIDDEN_IDENTIFIERS.has(name)) {`,
        replace: `  if (false) {`,
      },
    ],
    tests,
  },
  {
    name: 'computeRetentionFloor stops at first matching segment instead of latest',
    edits: [
      {
        file: '../src/journalRetention.ts',
        find: `  for (let i = 0; i < segments.length; i++) {
    if (segments[i]!.baseRevision <= targetFloor) {
      chosenPos = i
    } else {
      break
    }
  }`,
        replace: `  for (let i = 0; i < segments.length; i++) {
    if (segments[i]!.baseRevision <= targetFloor) {
      chosenPos = i
      break
    } else {
      break
    }
  }`,
      },
    ],
    tests,
  },
  {
    name: 'a commit against another version is taken',
    edits: [
      {
        file: '../src/journalStore.ts',
        find: 'current.version === version\n',
        replace: 'current.version !== undefined\n',
      },
    ],
    tests,
  },
  {
    name: 'a commit keeps the count of entries it had',
    edits: [
      {
        file: '../src/journalStore.ts',
        find: 'entriesSinceCompact: change.entriesSinceCompact',
        replace: 'entriesSinceCompact: log.entriesSinceCompact',
      },
    ],
    tests: ['packages/metakit/test/journal-head.test.ts'],
  },
  {
    name: 'a replay below the floor is not refused',
    edits: [
      { file: '../src/journalReplay.ts', find: 'if (target < floor)', replace: 'if (false)' },
    ],
    tests,
  },
  {
    name: 'a replay past the head is not refused',
    edits: [{ file: '../src/journalReplay.ts', find: ' || target > head', replace: '' }],
    tests,
  },
  {
    name: 'a replay folds the first retained segment',
    edits: [
      {
        file: '../src/journalReplay.ts',
        find: 'if (each.baseRevision <= target) segment = each',
        replace: 'if (each.baseRevision < 0) segment = each',
      },
    ],
    tests,
  },
  {
    name: 'a write at no place of the Schema is applied',
    edits: [
      {
        file: '../src/journalFold.ts',
        find: 'isValidWritePlace(ast, write) ? decodeWriteWire(ast, write) : undefined',
        replace: 'decodeWriteWire(ast, write)',
      },
    ],
    tests,
  },
  {
    name: 'a secret stays in a key that may be left out',
    edits: [
      {
        file: '../src/journalRedactNormalize.ts',
        find: "fieldPlan._tag === 'OmitRedacted' && Redacted.isRedacted(val)",
        replace: 'false && Redacted.isRedacted(val)',
      },
    ],
    tests,
  },
  {
    name: 'a union two of whose members disagree gives the first reading',
    edits: [
      {
        file: '../src/journalRedactNormalize.ts',
        find: 'if (read.slice(1).some(other => !sameLive(read[0], other))) throw new Ambiguous()',
        replace: 'void sameLive',
      },
    ],
    tests,
  },
]
