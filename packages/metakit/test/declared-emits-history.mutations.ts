/** `pnpm mutate packages/metakit/test/declared-emits-history.mutations.ts` */
const tests = ['packages/metakit/test/declared-emits-history.test.ts']
const replay = ['packages/metakit/test/declared-emits-replay.test.ts']

export default [
  {
    name: 'record decoding asks for encoded fields after the step decoded them',
    edits: [
      {
        file: '../src/machineRecords.ts',
        find: 'schemas.map(schema => Schema.toType(schema))',
        replace: 'schemas',
      },
    ],
    tests,
  },
  {
    name: 'a journal certifies an agreeing old recording whose transition identity drifted',
    edits: [
      {
        file: '../src/journalReport.ts',
        find: "identity._tag === 'Pinned' && run._tag === 'Agreed'",
        replace: "run._tag === 'Agreed'",
      },
    ],
    tests: ['packages/metakit/test/old-emitted-texts.test.ts'],
  },
  {
    name: 'record Schemas follow a field read even under a declared destination',
    edits: [
      {
        file: '../src/machineRecords.ts',
        find: 'destinationOf(entry)?.schema ??',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'the history decoder insists that declared records are logical reads',
    edits: [
      {
        file: '../src/historyEntryDecode.ts',
        find: '(arm !== undefined && declaredRecord(arm.emits, record)) ||',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'history treats a declared omission as an old spelling of null',
    edits: [
      {
        file: '../src/historyVerify.ts',
        find: 'emits: transition?.emits ?? []',
        replace: 'emits: []',
      },
    ],
    tests: replay,
  },
  {
    name: 'the journal treats a declared omission as an old spelling of null',
    edits: [
      {
        file: '../src/journalVerify.ts',
        find: 'emits: arm.emits,',
        replace: 'emits: [],',
      },
    ],
    tests: replay,
  },
]
