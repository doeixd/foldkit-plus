/**
 * Mutation spec for MetaKit History:
 * `pnpm mutate packages/metakit/test/history.mutations.ts`.
 */
const tests = ['packages/metakit/test/history.test.ts']

export default [
  {
    name: 'verify does not stop on emitted record mismatch',
    edits: [
      {
        file: '../src/historyWitness.ts',
        find: `  for (let i = 0; i < expected.length; i++) {
    if (encodeForCompare(undefined, expected[i]) !== encodeForCompare(undefined, actual[i])) {
      return Option.some([{ _tag: 'Emitted', index: i }])
    }
  }`,
        replace: `  for (let i = 0; i < expected.length; i++) {
    if (false) {
      return Option.some([{ _tag: 'Emitted', index: i }])
    }
  }`,
      },
    ],
    tests,
  },
  {
    name: 'verify skips comparing refusal fields in Authored',
    edits: [
      {
        file: '../src/historyVerify.ts',
        find: `            if (runner.fidelity === 'full' && !matchesWhyPattern(pattern, normalizedAnswer.why)) {`,
        replace: `            if (false) {`,
      },
    ],
    tests,
  },
  {
    name: 'verify does not taint places written by a skipped entry',
    edits: [
      {
        file: '../src/historyVerify.ts',
        find: `                for (const p of writeTargetPaths(writes)) tainted.add(pathKey(p))`,
        replace: `                for (const _p of writeTargetPaths(writes)) {
                  // dropped taint
                }`,
      },
    ],
    tests,
  },
  {
    name: 'decode skips maxBytes limit check',
    edits: [
      {
        file: '../src/historySchema.ts',
        find: `  const bytes = textEncoder.encode(json).byteLength
  if (bytes > options.maxBytes) {`,
        replace: `  const bytes = textEncoder.encode(json).byteLength
  if (false && bytes > options.maxBytes) {`,
      },
    ],
    tests,
  },
  {
    name: 'decode skips maxDepth limit check',
    edits: [
      {
        file: '../src/historySchema.ts',
        find: `      depth++
      if (depth > options.maxDepth) {`,
        replace: `      depth++
      if (false && depth > options.maxDepth) {`,
      },
    ],
    tests,
  },
  {
    name: 'decode skips format version check',
    edits: [
      {
        file: '../src/historyCodec.ts',
        find: `    if (parsed.format !== FORMAT) {`,
        replace: `    if (false) {`,
      },
    ],
    tests,
  },
  {
    name: 'decode skips write-place validation for __proto__',
    edits: [
      {
        file: '../src/historyFlow.ts',
        find: `  for (const seg of write.path) {
    if (FORBIDDEN_KEYS.has(seg)) return false
  }`,
        replace: `  for (const _seg of write.path) {
    if (false) return false
  }`,
      },
    ],
    tests,
  },
  {
    name: 'schema allows unwrapped Schema.Redacted',
    edits: [
      {
        file: '../src/historyRedact.ts',
        find: `  if (isRedactedAst(ast)) {
    if (!allowRedactedHere) {`,
        replace: `  if (isRedactedAst(ast)) {
    if (false) {`,
      },
    ],
    tests,
  },
  {
    name: 'schema allows secret flow into emit when',
    edits: [
      {
        file: '../src/historyFlow.ts',
        find: `      if (Option.isSome(emit.when)) {
        const leak = nodeReadsRedacted(emit.when.value, allRedacted)
        if (Option.isSome(leak)) {`,
        replace: `      if (Option.isSome(emit.when)) {
        const leak = nodeReadsRedacted(emit.when.value, allRedacted)
        if (false && Option.isSome(leak)) {`,
      },
    ],
    tests,
  },
  {
    name: 'passed accepts state-only fidelity',
    edits: [
      {
        file: '../src/historyWitness.ts',
        find: `  verification.run._tag === 'Agreed' &&
  verification.run.fidelity === 'full'`,
        replace: `  verification.run._tag === 'Agreed'`,
      },
    ],
    tests,
  },
  {
    name: 'adopt allows a Rejected entry',
    edits: [
      {
        file: '../src/historyAuthor.ts',
        find: `    if (entry.command._tag === 'Rejected') {
      return Result.fail(new AdoptError({ reason: 'rejected-entry', entry: i }))
    }`,
        replace: `    if (false && entry.command._tag === 'Rejected') {
      return Result.fail(new AdoptError({ reason: 'rejected-entry', entry: i }))
    }`,
      },
    ],
    tests,
  },
  {
    name: 'replay ignores previous segment link',
    edits: [
      {
        file: '../src/historyReplay.ts',
        find: `  if (history._tag === 'Recorded' && Option.isSome(history.previous)) {
    return Result.fail(new ReplayError({ reason: 'has-previous', at: [] }))
  }`,
        replace: `  if (false && history._tag === 'Recorded' && Option.isSome(history.previous)) {
    return Result.fail(new ReplayError({ reason: 'has-previous', at: [] }))
  }`,
      },
    ],
    tests,
  },
  {
    name: 'verify given no budget runs without a limit',
    edits: [
      {
        file: '../src/historyBudget.ts',
        find: `  const budget = given ?? DEFAULT_BUDGET`,
        replace: `  const budget = given ?? {
    steps: Number.MAX_SAFE_INTEGER,
    evaluations: Number.MAX_SAFE_INTEGER,
  }`,
      },
    ],
    tests,
  },
  {
    name: 'an Exceeded run never says the default budget was used',
    edits: [
      {
        file: '../src/historyBudget.ts',
        find: `      limit: budget[which],
      defaulted,`,
        replace: `      limit: budget[which],
      defaulted: false,`,
      },
    ],
    tests,
  },
]
