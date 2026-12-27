/**
 * The state a journal gives is the one its log folds to:
 * `pnpm mutate packages/metakit/test/journal-head.mutations.ts`.
 */
const tests = ['packages/metakit/test/journal-head.test.ts']
const core = ['packages/metakit/test/journal-core.test.ts']
const ops = ['packages/metakit/test/journal-ops-verify-codec.test.ts']

export default [
  {
    name: 'a head is remembered though it can change',
    edits: [
      {
        file: '../src/journalHead.ts',
        find: 'if (settled(state)) heads.set',
        replace: 'if (settled(state) || true) heads.set',
      },
    ],
    tests,
  },
  {
    name: 'the state before a step is remembered as the one after it',
    edits: [
      {
        file: '../src/journalOps.ts',
        find: 'rememberHead(change.last, schema, next)',
        replace: 'rememberHead(change.last, schema, state)',
      },
    ],
    tests,
  },
  {
    name: 'a head is remembered for any Schema',
    survives:
      'an operation has already found the Schema’s hash the one the segment pins, and two Schemas of one hash read a start alike, so no known pair shows it',
    edits: [
      {
        file: '../src/journalHead.ts',
        find: 'known !== undefined && known.ast === schema.ast',
        replace: 'known !== undefined',
      },
    ],
    tests,
  },
  {
    name: 'an edit reaches the plan of the remembered heads',
    edits: [
      {
        file: '../src/transitionObservePlan.ts',
        find: 'return projected === undefined ? undefined : sealed(projected)',
        replace: 'return (void sealed, projected)',
      },
    ],
    tests,
  },
  {
    name: 'a held segment is not frozen',
    edits: [
      {
        file: '../src/journalData.ts',
        find: 'const out = freeze(copied.success as object)',
        replace: 'const out = copied.success as object',
      },
    ],
    tests,
  },
  {
    name: 'a log may hold a segment nobody made',
    edits: [
      {
        file: '../src/journalSegment.ts',
        find: "if (!isOwned(segment)) return refuse(i, 'not-owned')",
        replace: "if (typeof segment !== 'object') return refuse(i, 'not-owned')",
      },
    ],
    tests,
  },
  {
    name: 'a log may be another stream’s',
    edits: [
      {
        file: '../src/journalSegment.ts',
        find: "if (named.name !== stream.name) return refuse('wrong-stream')",
        replace: 'void named',
      },
    ],
    tests,
  },
  {
    name: 'a log’s segments may be out of place',
    edits: [
      {
        file: '../src/journalSegment.ts',
        find: 'if (failures.length > 0) return refuse(segment.index, placeReason(failures))',
        replace: 'void placeReason',
      },
    ],
    tests,
  },
  {
    name: 'a log’s count is any number',
    edits: [
      {
        file: '../src/journalSegment.ts',
        find: "if (!isCount(entriesSinceCompact)) return refuse(0, 'discontinuous')",
        replace: 'void 0',
      },
    ],
    tests,
  },
  {
    name: 'an entry of a changed arm joins the segment (#930)',
    edits: [
      {
        file: '../src/journalPins.ts',
        find: "if (answers.some(([, answer]) => answer === 'Changed')) return Option.none()",
        replace: 'void 0',
      },
    ],
    tests,
  },
  {
    name: 'a start holds null where undefined is read',
    survives:
      'the log tells null, undefined and a key left out apart, and a class with a constructor of its own has no identity to pin, so no known state is read back as another',
    edits: [
      {
        file: '../src/journalHead.ts',
        find: '    yield* readsBack(absent, read, [])\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a step’s state is not held to what its writes give',
    survives:
      'what each write stores is read back as itself (as a start is), so no known step shows it',
    edits: [
      {
        file: '../src/journalEntry.ts',
        find: '    yield* readsBack(absent, folded.success, [])\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a step’s command is not held to what the log gives',
    survives:
      'a step refuses at its input an instance its Schema would build as another one, a Schema of the author’s own codec is refused where the machine’s codecs are made, and a text two members of a union read apart names its member; so no known command reaches this',
    edits: [
      {
        file: '../src/journalEntry.ts',
        find: '      yield* commandReadsBack(arm, ran.command, read.command, place)\n',
        replace: '      void commandReadsBack\n',
      },
    ],
    tests,
  },
  {
    name: 'what a step emitted is not held to what the log gives',
    survives:
      'a record is made of the state and what the message brought, which are read back before it, so no known step shows it alone',
    edits: [
      {
        file: '../src/journalEntry.ts',
        find: '        yield* emittedReadsBack(arm, ran.outcome.emitted, read.outcome.emitted, place)\n',
        replace: '        void emittedReadsBack\n',
      },
    ],
    tests,
  },
  {
    name: '-0 is 0 to a journal',
    edits: [
      {
        file: '../src/journalData.ts',
        find: "same(value, -0) ? refuse('the number -0') : Result.succeed(value)",
        replace: 'Result.succeed(value)',
      },
    ],
    tests,
  },
  {
    name: 'an entry none of which ran passes',
    edits: [
      {
        file: '../src/journalReport.ts',
        find: "run._tag === 'Agreed' &&",
        replace: "(run._tag === 'Agreed' || run._tag === 'Partial') &&",
      },
    ],
    tests,
  },
  {
    name: 'an arm with other pins passes',
    edits: [
      { file: '../src/journalReport.ts', find: "identity._tag === 'Pinned' &&", replace: '' },
    ],
    tests,
  },
  {
    name: 'a start its Schema refuses is taken',
    edits: [
      {
        file: '../src/journalVerify.ts',
        find: "stopped = Option.some({ _tag: 'StartRefused', at: start.failure })",
        replace: 'void start',
      },
    ],
    tests,
  },
  {
    name: 'a compaction drops a segment the next does not follow from',
    edits: [
      {
        file: '../src/journalCompact.ts',
        find: 'if (Option.isSome(parted)) return yield* refuse(next.index, parted.value)',
        replace: 'void parted',
      },
    ],
    tests,
  },
  {
    name: 'a compaction crosses a migration nobody accepted',
    edits: [
      {
        file: '../src/journalCompact.ts',
        find: ' && !includes(accepted, index)',
        replace: ' && accepted.length < 0',
      },
    ],
    tests,
  },
  {
    name: 'replayAcross agrees with any start',
    edits: [
      {
        file: '../src/journalMigrate.ts',
        find: "_tag: parted.value.length === 0 ? ('Agreed' as const) : ('Differs' as const)",
        replace: "_tag: 'Agreed' as const",
      },
    ],
    tests,
  },
  {
    name: 'a migration run on another definition than the log’s',
    edits: [
      {
        file: '../src/journalMigrate.ts',
        find: 'if (names.length > 0) {',
        replace: 'if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'a migration may read a secret',
    edits: [
      {
        file: '../src/journalMigrate.ts',
        find: 'if (Option.isSome(read)) {',
        replace: 'if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'an append does not tell of its compaction',
    edits: [
      {
        file: '../src/journalOps.ts',
        find: 'compaction: Option.map(planned, plan => Result.map(plan, ({ compacted }) => compacted)),',
        replace: 'compaction: Option.none(),',
      },
    ],
    tests,
  },
  {
    name: 'a compaction does not start the count again',
    edits: [
      {
        file: '../src/journalOps.ts',
        find: '        dropBefore,\n        entriesSinceCompact: 0,',
        replace: '        dropBefore,\n        entriesSinceCompact: log.entriesSinceCompact,',
      },
    ],
    tests,
  },
  {
    name: 'an append’s compaction is a change of its own, lost',
    edits: [
      {
        file: '../src/journalOps.ts',
        find: 'Option.isSome(dropBefore) ? { ...appended, dropBefore, entriesSinceCompact: 0 } : appended',
        replace: 'appended',
      },
    ],
    tests,
  },
  {
    name: 'the revision a caller read is not asked',
    edits: [
      {
        file: '../src/journalOps.ts',
        find: 'if (expectedRevision !== undefined && expectedRevision !== actual)',
        replace: 'if (false)',
      },
    ],
    tests: ops,
  },
  {
    name: 'a log written under another state Schema is gone on with',
    edits: [
      {
        file: '../src/journalOps.ts',
        find: 'if ((yield* schemaHash(schema)) !== segment.pins.stateSchema)',
        replace: "if ((yield* schemaHash(schema)) === '')",
      },
    ],
    tests,
  },
  {
    name: 'an install the check refuses is committed',
    edits: [
      {
        file: '../src/journalOps.ts',
        find: "Result.mapError(admit(schema, live), at => refuse('invalid-state', placeText(at)))",
        replace:
          "Result.mapError(Result.orElse(admit(schema, live), () => Result.succeed(live)), at => refuse('invalid-state', placeText(at)))",
      },
    ],
    tests: ops,
  },
  {
    name: 'an install is not held to what its stored writes give',
    survives:
      'what is stored is the encoding of the very writes that were applied, so no known install gives two states: it holds the encoder to that',
    edits: [
      {
        file: '../src/journalOps.ts',
        find: 'if (!Option.exists(parted, ({ length }) => length === 0))',
        replace: 'if ((void parted, false))',
      },
    ],
    tests,
  },
]
