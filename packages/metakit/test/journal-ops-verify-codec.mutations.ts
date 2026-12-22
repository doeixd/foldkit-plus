/**
 * Mutation spec for MetaKit Journal Phase 2 (ops, verify, codec):
 * `pnpm mutate packages/metakit/test/journal-ops-verify-codec.mutations.ts`.
 */
const tests = ['packages/metakit/test/journal-ops-verify-codec.test.ts']

export default [
  {
    name: 'open takes a start its Schema refuses',
    edits: [
      {
        file: '../src/journalHead.ts',
        find: 'return Result.isFailure(checked)\n    ?',
        replace:
          'return Result.isFailure(checked) && placeOf(schema.ast, checked.failure).length < 0\n    ?',
      },
    ],
    tests,
  },
  {
    name: 'install stores a live secret',
    survives:
      'the codec a write is encoded with writes the marker of a live secret too; an installed write goes through both, as a recorded one does',
    edits: [
      {
        file: '../src/journalOps.ts',
        find: 'of sanitizeObservedWrites(ast, copied)',
        replace: 'of copied',
      },
    ],
    tests,
  },
  {
    name: 'install takes a write at no place of the Schema',
    edits: [
      {
        file: '../src/journalOps.ts',
        find: 'if (misplaced !== undefined) {',
        replace: 'if (misplaced !== undefined && false) {',
      },
    ],
    tests,
  },
  {
    name: 'verify goes past its step budget',
    edits: [
      {
        file: '../src/journalVerify.ts',
        find: 'if (stepsUsed >= budget.steps)',
        replace: 'if (false)',
      },
    ],
    tests,
  },
  {
    name: 'verify counts each segment’s steps from none',
    edits: [
      {
        file: '../src/journalVerify.ts',
        find: '      let route: Option.Option<StructuralRoute> = Option.none()\n',
        replace:
          '      let route: Option.Option<StructuralRoute> = Option.none()\n      stepsUsed = 0\n',
      },
    ],
    tests,
  },
  {
    name: 'a link that names another hash agrees',
    edits: [
      {
        file: '../src/journalCompact.ts',
        find: 'Option.contains(fromLog(segment.previous), hash)',
        replace: "hash !== ''",
      },
    ],
    tests,
  },
  {
    name: 'restore reads text past its limits',
    edits: [
      {
        file: '../src/journalCodec.ts',
        find: '    yield* Effect.fromResult(validateJsonLimits(text, limits))\n',
        replace: '    void validateJsonLimits\n',
      },
    ],
    tests,
  },
  {
    name: 'pending commands may share an id',
    edits: [
      {
        file: '../src/journalPending.ts',
        find: 'intentIdIssue(id) ?? (before.has(id)',
        replace: 'intentIdIssue(id) ?? (false',
      },
    ],
    tests,
  },
]
