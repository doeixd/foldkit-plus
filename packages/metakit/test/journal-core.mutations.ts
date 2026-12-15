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
        find: `  if (name.includes('/') || name.includes('\\\\') || name.includes('..')) {`,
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
    name: 'memoryStore commit drops expectedRevision conflict check',
    edits: [
      {
        file: '../src/journalStore.ts',
        find: `          if (current.headRevision !== expectedRevision) {`,
        replace: `          if (false && current.headRevision !== expectedRevision) {`,
      },
    ],
    tests,
  },
  {
    name: 'memoryStore commit skips entriesSinceCompact increment',
    edits: [
      {
        file: '../src/journalStore.ts',
        find: `            entriesSinceCompact: current.entriesSinceCompact + update.appendedEntries,`,
        replace: `            entriesSinceCompact: current.entriesSinceCompact,`,
      },
    ],
    tests,
  },
  {
    name: 'replay skips RevisionCompactedError floor check',
    edits: [
      {
        file: '../src/journalReplay.ts',
        find: `    if (target < snapshot.floorRevision) {`,
        replace: `    if (false && target < snapshot.floorRevision) {`,
      },
    ],
    tests,
  },
  {
    name: 'replay skips isBrandedHistory guard',
    edits: [
      {
        file: '../src/journalReplay.ts',
        find: `    if (!isBrandedHistory(segment.recorded)) {`,
        replace: `    if (false && !isBrandedHistory(segment.recorded)) {`,
      },
    ],
    tests,
  },
  {
    name: 'replay picks first segment instead of latest on Checkpoint boundary',
    edits: [
      {
        file: '../src/journalReplay.ts',
        find: `  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i]!
    if (seg.baseRevision <= target) {
      chosen = seg
    }
  }`,
        replace: `  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i]!
    if (seg.baseRevision <= target) {
      chosen = seg
      break
    }
  }`,
      },
    ],
    tests,
  },
  {
    name: 'replay skips normalizeRedactedByPlan',
    edits: [
      {
        file: '../src/journalReplay.ts',
        find: `    const state = normalizeRedactedByPlan(current as S, rPlan)`,
        replace: `    const state = current as S`,
      },
    ],
    tests,
  },
  {
    name: 'journalRedactNormalize skips omitting OmitRedacted key',
    edits: [
      {
        file: '../src/journalRedactNormalize.ts',
        find: `          if (fieldPlan._tag === 'OmitRedacted' && isRedactedMarker(val)) {
            changed = true
            continue
          }`,
        replace: `          if (false && fieldPlan._tag === 'OmitRedacted' && isRedactedMarker(val)) {
            changed = true
            continue
          }`,
      },
    ],
    tests,
  },
]
