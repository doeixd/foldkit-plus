/**
 * Mutation spec for MetaKit Journal Phase 2 (ops, verify, codec):
 * `pnpm mutate packages/metakit/test/journal-ops-verify-codec.mutations.ts`.
 */
const tests = ['packages/metakit/test/journal-ops-verify-codec.test.ts']

export default [
  {
    name: 'open skips WholeCheck validation on start state',
    edits: [
      {
        file: '../src/journalOps.ts',
        find: `    const checked = checkerOf(rebuilt(machine.stateSchema))(start)
    if (Result.isFailure(checked)) {`,
        replace: `    const checked = checkerOf(rebuilt(machine.stateSchema))(start)
    if (false && Result.isFailure(checked)) {`,
      },
    ],
    tests,
  },
  {
    name: 'install skips sanitizeObservedWrites before storing boundary writes',
    edits: [
      {
        file: '../src/journalOps.ts',
        find: `    const sanitizedWrites = sanitizeObservedWrites(ast, writes)`,
        replace: `    const sanitizedWrites = writes`,
      },
    ],
    tests,
  },
  {
    name: 'install skips isValidWritePlace check',
    edits: [
      {
        file: '../src/journalOps.ts',
        find: `      if (!isValidWritePlace(ast, w)) {`,
        replace: `      if (false && !isValidWritePlace(ast, w)) {`,
      },
    ],
    tests,
  },
  {
    name: 'install skips WholeCheck on resulting state',
    edits: [
      {
        file: '../src/journalOps.ts',
        find: `    const checked = checkerOf(rebuilt(machine.stateSchema))(nextState)
    if (Result.isFailure(checked)) {`,
        replace: `    const checked = checkerOf(rebuilt(machine.stateSchema))(nextState)
    if (false && Result.isFailure(checked)) {`,
      },
    ],
    tests,
  },
  {
    name: 'verify skips CheckpointStateMismatch check',
    edits: [
      {
        file: '../src/journalVerify.ts',
        find: `              if (prevWire !== startWire || !sameInMemoryRedacted(normPrev, normStart)) {`,
        replace: `              if (false && (prevWire !== startWire || !sameInMemoryRedacted(normPrev, normStart))) {`,
      },
    ],
    tests,
  },
  {
    name: 'verify skips PreviousHashMismatch check',
    edits: [
      {
        file: '../src/journalVerify.ts',
        find: `          Result.isFailure(prevHashRes) ||
          Option.isNone(seg.recorded.previous) ||
          seg.recorded.previous.value !== prevHashRes.success`,
        replace: `          false &&
          (Result.isFailure(prevHashRes) ||
            Option.isNone(seg.recorded.previous) ||
            seg.recorded.previous.value !== prevHashRes.success)`,
      },
    ],
    tests,
  },
  {
    name: 'verify drops initialTaint threading across segments',
    edits: [
      {
        file: '../src/journalVerify.ts',
        find: `        initialTaint: activeTaint,`,
        replace: `        initialTaint: new Set<string>(),`,
      },
    ],
    tests,
  },
  {
    name: 'verify stops decrementing step budget across segments',
    edits: [
      {
        file: '../src/journalVerify.ts',
        find: `      remainingSteps = Math.max(0, remainingSteps - segRes.stepsUsed)`,
        replace: `      remainingSteps = Math.max(0, remainingSteps)`,
      },
    ],
    tests,
  },
  {
    name: 'decodeEnvelope skips validateJsonLimits check',
    edits: [
      {
        file: '../src/journalCodec.ts',
        find: `    yield* Effect.fromResult(validateJsonLimits(json, options))
    let parsed: unknown
    try {
      parsed = JSON.parse(json)
    } catch {
      return yield* new HistoryDecodeError({ phase: 'json', detail: 'invalid JSON syntax' })
    }
    if (!isPlainRecord(parsed) || typeof parsed.format !== 'string') {`,
        replace: `    let parsed: unknown
    try {
      parsed = JSON.parse(json)
    } catch {
      return yield* new HistoryDecodeError({ phase: 'json', detail: 'invalid JSON syntax' })
    }
    if (!isPlainRecord(parsed) || typeof parsed.format !== 'string') {`,
      },
    ],
    tests,
  },
  {
    name: 'decodePending skips duplicate id check',
    edits: [
      {
        file: '../src/journalCodec.ts',
        find: `      if (seenIds.has(item.id)) {`,
        replace: `      if (false && seenIds.has(item.id)) {`,
      },
    ],
    tests,
  },
]
