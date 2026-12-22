/**
 * Mutation spec for the in-process JavaScript bundle `Host` (`hostJs.ts`):
 * `pnpm mutate packages/metakit/test/host-js.mutations.ts`.
 */
const tests = ['packages/metakit/test/host-js.test.ts']

export default [
  {
    name: 'buildJsHostTable lowers operators outside profile',
    edits: [
      {
        file: '../src/hostJs.ts',
        find: `    rows[opId] = admitted.has(opId)\n      ? Row.lower(coreOps[opId], \`js-host.\${opId}@1\`)`,
        replace: `    rows[opId] = true\n      ? Row.lower(coreOps[opId], \`js-host.\${opId}@1\`)`,
      },
    ],
    tests,
  },
  {
    name: 'runBatch skips protocol version check',
    edits: [
      {
        file: '../src/hostJs.ts',
        find: `        if (request.version !== BATCH_PROTOCOL_VERSION) {\n          return oneReason('version-mismatch', \`expected version \${BATCH_PROTOCOL_VERSION}\`)\n        }`,
        replace: `        if (false && request.version !== BATCH_PROTOCOL_VERSION) {\n          return oneReason('version-mismatch', \`expected version \${BATCH_PROTOCOL_VERSION}\`)\n        }`,
      },
    ],
    tests,
  },
  {
    name: 'admitAndRun skips expectedIdentity check',
    edits: [
      {
        file: '../src/hostJs.ts',
        find: `    if (options?.expectedIdentity !== undefined && request.identity !== options.expectedIdentity) {`,
        replace: `    if (false && options?.expectedIdentity !== undefined && request.identity !== options.expectedIdentity) {`,
      },
    ],
    tests,
  },
  {
    name: 'admitAndRun skips bundle profile check',
    edits: [
      {
        file: '../src/hostJs.ts',
        find: `    if (bundle.profile !== profile.id) {`,
        replace: `    if (false && bundle.profile !== profile.id) {`,
      },
    ],
    tests,
  },
  {
    name: 'admitAndRun skips bundle bounds limit check',
    edits: [
      {
        file: '../src/hostJs.ts',
        find: '    const recomputed = yield* checkBundle(bundle, limits).pipe(',
        replace:
          '    const recomputed = yield* (Effect.void as ReturnType<typeof checkBundle>).pipe(',
      },
    ],
    tests,
  },
  {
    name: 'admitAndRun skips bundle fingerprint verification',
    edits: [
      {
        file: '../src/hostJs.ts',
        find: `    if (recomputed.success !== bundle.fingerprint) {`,
        replace: `    if (false && recomputed.success !== bundle.fingerprint) {`,
      },
    ],
    tests,
  },
  {
    name: 'admitAndRun skips requireIdentityMatch check',
    edits: [
      {
        file: '../src/hostJs.ts',
        find: `    if (options?.requireIdentityMatch === true && request.identity !== bundle.fingerprint) {`,
        replace: `    if (false && options?.requireIdentityMatch === true && request.identity !== bundle.fingerprint) {`,
      },
    ],
    tests,
  },
  {
    name: 'admitAndRun skips duplicate call id rejection',
    edits: [
      {
        file: '../src/hostJs.ts',
        find: `      if (seenIds.has(entry.id))\n        return oneReason('malformed-request', \`duplicate call id "\${entry.id}"\`)`,
        replace: `      if (false && seenIds.has(entry.id))\n        return oneReason('malformed-request', \`duplicate call id "\${entry.id}"\`)`,
      },
    ],
    tests,
  },
  {
    name: 'admitAndRun skips call/bundle kind mismatch rejection',
    edits: [
      {
        file: '../src/hostJs.ts',
        find: `      if (!callMatchesBundle(bundle, entry.call)) {`,
        replace: `      if (false && !callMatchesBundle(bundle, entry.call)) {`,
      },
    ],
    tests,
  },
  {
    name: 'rebuildNodes ignores refused operator row in sealed table',
    edits: [
      {
        file: '../src/hostJs.ts',
        find: `                Refuse: ({ reason }) => failReason('unsupported-program', \`node \${i}: \${reason}\`),`,
        replace: `                Refuse: () => Effect.succeed(Node.Call({ op: coreOps[id], args: args.map(at) })),`,
      },
    ],
    tests,
  },
  {
    name: 'buildTransition ignores options.schemas and skips schema-backed assemble',
    edits: [
      {
        file: '../src/hostJs.ts',
        find: `  if (options?.schemas !== undefined) {`,
        replace: `  if (false && options?.schemas !== undefined) {`,
      },
    ],
    tests,
  },
  {
    name: 'jsHost skips default wireRoundTrip bounded codec check',
    edits: [
      {
        file: '../src/hostJs.ts',
        find: `  const roundTrip = options?.wireRoundTrip !== false`,
        replace: `  const roundTrip = false`,
      },
    ],
    tests,
  },
]
