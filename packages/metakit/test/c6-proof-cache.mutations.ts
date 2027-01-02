/**
 * W4 step C6's kept proofs, broken in turn:
 * `pnpm mutate packages/metakit/test/c6-proof-cache.mutations.ts` checks that
 * a test fails for every one.
 */
const tests = ['packages/metakit/test/c6-proof-cache.test.ts']
const file = '../src/prove/evidence.ts'

export default [
  {
    name: 'an Unknown is kept as a proof and reused as a pass',
    edits: [
      {
        file,
        find: '    if (Verdict.isTrue(verdict)) {',
        replace: '    if (!Verdict.isFalse(verdict)) {',
      },
    ],
    tests,
  },
  {
    name: 'a proof is keyed by the executable hash, so a changed ensures is served the stale proof',
    edits: [
      {
        file: '../src/prove/machine.ts',
        find: '          contract: Effect.map(transitionHashes(tr), ({ contract }) => contract),',
        replace:
          '          contract: Effect.map(transitionHashes(tr), ({ executable }) => executable),',
      },
    ],
    tests,
  },
  {
    name: "a function's proof is keyed by its executable hash",
    edits: [
      {
        file: '../src/prove/fn.ts',
        find: '        contract: Effect.map(fnHashes(fn), ({ contract }) => contract),',
        replace: '        contract: Effect.map(fnHashes(fn), ({ executable }) => executable),',
      },
    ],
    tests,
  },
  {
    name: "the key ignores the solver's version",
    edits: [
      {
        file,
        find: '      profile: `${backend.name}/${backend.encoding}@${version}`,',
        replace: '      profile: `${backend.name}/${backend.encoding}`,',
      },
    ],
    tests,
  },
  {
    name: 'the key ignores the timeout',
    edits: [
      {
        file,
        find: '      assumptions: { ...subject.assumptions, front },',
        replace: '      assumptions: { front },',
      },
    ],
    tests,
  },
  {
    name: 'a proof under no timeout has no key, and is never kept',
    edits: [
      {
        file: '../src/prove/solve.ts',
        find: "return timeoutMs === Infinity ? 'none' : timeoutMs",
        replace: 'return timeoutMs',
      },
    ],
    tests,
  },
  {
    name: 'a proof under no timeout is kept as one under the default',
    edits: [
      {
        file: '../src/prove/solve.ts',
        find: "return timeoutMs === Infinity ? 'none' : timeoutMs",
        replace: 'return timeoutMs === Infinity ? DEFAULT_TIMEOUT_MS : timeoutMs',
      },
    ],
    tests,
  },
  {
    name: 'a solver that names no version keeps proofs',
    edits: [
      {
        file,
        find: '    if (backend.version === undefined) return Option.none()\n    const version = yield* backend.version',
        replace: "    const version = yield* (backend.version ?? Effect.succeed('none'))",
      },
    ],
    tests,
  },
  {
    name: 'a kept value is read without decoding',
    edits: [
      {
        file: '../src/evidenceStore.ts',
        find: "  return Result.mapError(\n    Schema.decodeUnknownResult(envelopeOf(schema))(openTaken(got.taken), {\n      onExcessProperty: 'error',\n    }),\n    String,\n  )",
        replace:
          '  // cast: a mutation.\n  return Result.succeed(openTaken(got.taken) as KeptOutput<A>)',
      },
    ],
    tests,
  },
  {
    name: 'no store is read even where one is provided',
    edits: [
      {
        file,
        find: '    if (Option.isNone(store)) return { value: yield* prove, reused: false }',
        replace: '    return { value: yield* prove, reused: false }',
      },
    ],
    tests,
  },
]
