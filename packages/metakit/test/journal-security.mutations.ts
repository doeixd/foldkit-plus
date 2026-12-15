/**
 * Security mutation spec for MetaKit Journal & VisibleModel (H1-H4, M1-M4, L1-L4):
 * `pnpm mutate packages/metakit/test/journal-security.mutations.ts`.
 */
const tests = ['packages/metakit/test/journal-security.test.ts']

export default [
  {
    name: 'H1: skip UnverifiedMigration failure on Migration boundary',
    edits: [
      {
        file: '../src/journalVerify.ts',
        find: `            boundaryFailures.push({
              _tag: 'UnverifiedMigration',
              segmentIndex: seg.index,
              reason: pinMismatch ? 'schema-pin-mismatch' : 'no-migration-proof',
            })`,
        replace: `            void pinMismatch`,
      },
    ],
    tests,
  },
  {
    name: 'H2: skip isBrandedHistory check on Migration segment in replayAcross',
    edits: [
      {
        file: '../src/journalMigrate.ts',
        find: `          if (!isBrandedHistory(seg.recorded)) {
            return Result.fail(new ReplayError({ reason: 'unbranded', at: [] }))
          }`,
        replace: `          if (false && !isBrandedHistory(seg.recorded)) {
            return Result.fail(new ReplayError({ reason: 'unbranded', at: [] }))
          }`,
      },
    ],
    tests,
  },
  {
    name: 'H3: stop scrubbing live Redacted values in journalRedactNormalize',
    edits: [
      {
        file: '../src/journalRedactNormalize.ts',
        find: `const isRedactedValue = (value: unknown): boolean =>
  Redacted.isRedacted(value) || isRedactedMarker(value)`,
        replace: `const isRedactedValue = (value: unknown): boolean => isRedactedMarker(value)`,
      },
    ],
    tests,
  },
  {
    name: 'H4: skip Map sanitization in sanitizeWriteValue',
    edits: [
      {
        file: '../src/historyEncode.ts',
        find: `  if (value instanceof Map) {`,
        replace: `  if (false && value instanceof Map) {`,
      },
    ],
    tests,
  },
  {
    name: 'M1: re-introduce isTerm guard in advanceDerived',
    edits: [
      {
        file: '../src/journalVisibleCore.ts',
        find: `    if (
      b !== undefined &&
      !updatedViaRows &&
      (ranEvaluate || writesOverlap(writes, b.sourcePath))
    ) {`,
        replace: `    if (b !== undefined && !updatedViaRows && ranEvaluate) {`,
      },
    ],
    tests,
  },
  {
    name: 'M2: drop allWritesWithin guard in Visible.rebase',
    edits: [
      {
        file: '../src/journalVisibleCore.ts',
        find: `    if (
      cw !== undefined &&
      cw.length > 0 &&
      prevPipe !== undefined &&
      allWritesWithin(cw, b.sourcePath)
    ) {`,
        replace: `    if (cw !== undefined && prevPipe !== undefined) {`,
      },
    ],
    tests,
  },
  {
    name: 'M3: drop cyclic Lazy handling for recursive Schema.suspend',
    edits: [
      {
        file: '../src/journalRedactNormalize.ts',
        find: `    if (existing !== undefined) {
      existing.referenced = true
      return Option.some({ _tag: 'Lazy', get: () => existing.plan })
    }`,
        replace: `    if (existing !== undefined) {
      return Option.none()
    }`,
      },
    ],
    tests,
  },
  {
    name: 'M4: skip Initial index === 0 check in decodeEnvelope',
    edits: [
      {
        file: '../src/journalCodec.ts',
        find: `            if (seg.index !== 0) return 'initial segment must start at index 0'`,
        replace: `            if (false && seg.index !== 0) return 'initial segment must start at index 0'`,
      },
    ],
    tests,
  },
  {
    name: 'L1: allow "." in validateIdentifier',
    edits: [
      {
        file: '../src/journalTypes.ts',
        find: `  if (name === '.' || name.includes('/') || name.includes('\\\\') || name.includes('..')) {`,
        replace: `  if (name.includes('/') || name.includes('\\\\') || name.includes('..')) {`,
      },
    ],
    tests,
  },
  {
    name: 'L2: skip policy validation in Journal.open',
    edits: [
      {
        file: '../src/journalOps.ts',
        find: `    const policy = options?.policy === undefined ? keepAll : makeRetention(options.policy)`,
        replace: `    const policy = options?.policy ?? keepAll`,
      },
    ],
    tests,
  },
  {
    name: 'L3: omit foreign argument in Visible.make evalDerivedAll',
    edits: [
      {
        file: '../src/journalVisibleCore.ts',
        find: `  const baseDerived = evalDerivedAll(specs, base, baseKept, options?.foreign)`,
        replace: `  const baseDerived = evalDerivedAll(specs, base, baseKept)`,
      },
    ],
    tests,
  },
  {
    name: 'L4: ignore schema AST for redacted marker detection in journalVerify',
    edits: [
      {
        file: '../src/journalVerify.ts',
        find: `  if (isExactRedactedMarker(value)) {
    return curAst === undefined || isRedactedAst(curAst) || Option.isSome(isNullOrRedacted(curAst))
  }`,
        replace: `  if (isExactRedactedMarker(value)) {
    return true
  }`,
      },
    ],
    tests,
  },
  {
    name: 'Pass 2 M1: Journal.migrate commits unscrubbed crossed.segment',
    edits: [
      {
        file: '../src/journalMigrate.ts',
        find: `    const scrubbedSegment = Object.is(nextHead, crossed.segment.start)
      ? crossed.segment`,
        replace: `    const scrubbedSegment = true || Object.is(nextHead, crossed.segment.start)
      ? crossed.segment`,
      },
    ],
    tests,
  },
]
