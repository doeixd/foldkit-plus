/**
 * Security mutation spec for MetaKit Journal & VisibleModel (H1-H4, M1-M4, L1-L4):
 * `pnpm mutate packages/metakit/test/journal-security.mutations.ts`.
 */
const tests = ['packages/metakit/test/journal-security.test.ts']

export default [
  {
    name: 'H4: skip Map sanitization in sanitizeWriteValue',
    edits: [
      {
        file: '../src/historyEntryEncode.ts',
        find: `    if (value instanceof Map)`,
        replace: `    if (false && value instanceof Map)`,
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
        find: `    const policy = makeRetention(options?.policy)`,
        replace: `    const policy = options?.policy ?? makeRetention()`,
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
    name: 'H1: a migration boundary passes',
    edits: [
      {
        file: '../src/journalReport.ts',
        find: "  report.givenStarts.every(({ boundary }) => boundary !== 'Migration') &&\n",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'H2: replayAcross takes a segment out of place',
    edits: [
      {
        file: '../src/journalSegment.ts',
        find: 'if (failures.length > 0) return refuse(segment.index, placeReason(failures))',
        replace: 'void failures',
      },
    ],
    tests,
  },
  {
    name: 'H2: replayAcross starts under any Schema',
    edits: [
      {
        file: '../src/journalMigrate.ts',
        find: '(yield* schemaHash(schema)) !== segment.pins.stateSchema',
        replace: "(yield* schemaHash(schema)) === ''",
      },
    ],
    tests,
  },
  {
    name: 'M4: a restored segment may be out of its place',
    edits: [
      {
        file: '../src/journalCodec.ts',
        find: 'return misplaced.length === 0',
        replace: 'return misplaced.length >= 0',
      },
    ],
    tests,
  },
  {
    name: 'M4: the first segment may have any index',
    edits: [{ file: '../src/journalSegment.ts', find: '      expectIndex(0)\n', replace: '' }],
    tests,
  },
  {
    name: 'M4: a segment may start at another revision',
    edits: [
      {
        file: '../src/journalSegment.ts',
        find: 'else expectRevision(revisionAfter(before, boundary))',
        replace: 'else void 0',
      },
    ],
    tests,
  },
  {
    name: 'M4: the Schema may change with no migration',
    edits: [
      {
        file: '../src/journalSegment.ts',
        find: "if (from !== before.pins.stateSchema) out.push('schema')",
        replace: 'void from',
      },
    ],
    tests,
  },
  {
    name: 'L4: a record of the marker’s shape is a secret',
    edits: [
      {
        file: '../src/journalVerify.ts',
        find: 'sameText(raw.command, text)',
        replace: "!JSON.stringify(raw.command).includes('metakit/Redacted')",
      },
    ],
    tests,
  },
]
