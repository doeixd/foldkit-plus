/**
 * Mutation spec for W12 Item 16 Phase 1 & Phase 2:
 * `pnpm mutate packages/metakit/test/temporal-scenarios.mutations.ts`.
 */
const tests = ['packages/metakit/test/temporal-scenarios.test.ts']

export default [
  {
    name: 'BFS drops visited-state deduplication check',
    edits: [
      {
        file: '../src/temporalBfs.ts',
        find: `        const key = canonicalStateKey(nextState, redactedIds)
        if (!visited.has(key)) {`,
        replace: `        const key = canonicalStateKey(nextState, redactedIds)
        if (true) {`,
      },
    ],
    tests,
  },
  {
    name: 'BFS skips an arm during expansion',
    edits: [
      {
        file: '../src/temporalBfs.ts',
        find: `    for (let a = 0; a < prep.activeArms.length; a++) {`,
        replace: `    for (let a = 0; a < Math.max(0, prep.activeArms.length - 1); a++) {`,
      },
    ],
    tests,
  },
  {
    name: 'BFS dequeues LIFO instead of FIFO',
    edits: [
      {
        file: '../src/temporalBfs.ts',
        find: `  let head = 0
  while (head < nodes.length) {
    const nodeIndex = head++`,
        replace: `  const expanded = new Set<number>()
  while (expanded.size < nodes.length) {
    let nodeIndex = nodes.length - 1
    while (nodeIndex >= 0 && expanded.has(nodeIndex)) nodeIndex--
    if (nodeIndex < 0) break
    expanded.add(nodeIndex)`,
      },
    ],
    tests,
  },
  {
    name: 'BFS reports depth === maxDepth frontier state as deadEnd',
    edits: [
      {
        file: '../src/temporalBfs.ts',
        find: `    if (node.depth >= prep.bounds.maxDepth) {
      hitDepthCap = true
      continue
    }`,
        replace: `    if (node.depth >= prep.bounds.maxDepth) {
      hitDepthCap = true
      if (deadEndIndices.length < prep.bounds.maxDeadEnds) deadEndIndices.push(nodeIndex)
      continue
    }`,
      },
    ],
    tests,
  },
  {
    name: 'Tier 1 finite enumeration skips Schema.is filtering',
    edits: [
      {
        file: '../src/temporalInputs.ts',
        find: `    for (const v of finite.value) {
      if (!is(v)) continue`,
        replace: `    for (const v of finite.value) {
      if (false && !is(v)) continue`,
      },
    ],
    tests,
  },
  {
    name: 'prepareExploration drops arm assumption recording',
    edits: [
      {
        file: '../src/temporalBfs.ts',
        find: `      for (const detail of drawn.assumptions) {
        assumptionsObj[detail.key] = detail.summary
        assumptionDetails.push(detail)
      }`,
        replace: `      for (const detail of drawn.assumptions) {
        assumptionDetails.push(detail)
      }`,
      },
    ],
    tests,
  },
  {
    name: 'historyBuild skips checkedState start validation',
    edits: [
      {
        file: '../src/historyBuild.ts',
        find: `  try {
    return Effect.succeed(checkedState(machine.stateSchema, start, label))
  } catch (err) {`,
        replace: `  try {
    return Effect.succeed(start)
  } catch (err) {`,
      },
    ],
    tests,
  },
  {
    name: 'witnessTrace skips reached: true start-equality check',
    edits: [
      {
        file: '../src/historyBuild.ts',
        find: `      if (!matchesStart || withheld) {
        return yield* new WitnessError({ reason: 'claim-did-not-stand', arm: lastTag })
      }`,
        replace: `      if (false && (!matchesStart || withheld)) {
        return yield* new WitnessError({ reason: 'claim-did-not-stand', arm: lastTag })
      }`,
      },
    ],
    tests,
  },
  {
    name: 'stepCommands skips client-mode isClientArm enforcement',
    edits: [
      {
        file: '../src/historyBuild.ts',
        find: `      if (mode === 'client' && !isClientArm(tr)) {`,
        replace: `      if (false && mode === 'client' && !isClientArm(tr)) {`,
      },
    ],
    tests,
  },
  {
    name: 'witnessTrace skips core-op validation on Predicate claims',
    edits: [
      {
        file: '../src/historyBuild.ts',
        find: `    if (claim._tag === 'Predicate' && !hasOnlyCoreOps(nodeOf(claim.expr))) {`,
        replace: `    if (false && claim._tag === 'Predicate' && !hasOnlyCoreOps(nodeOf(claim.expr))) {`,
      },
    ],
    tests,
  },
  {
    name: 'stepCommands skips step-1 refusal rejection',
    edits: [
      {
        file: '../src/historyBuild.ts',
        find: `        if (isStepOneRefusal(why)) {
          return yield* new UnrecordableError({ reason: 'unencodable', at: [] })
        }`,
        replace: `        if (false && isStepOneRefusal(why)) {
          return yield* new UnrecordableError({ reason: 'unencodable', at: [] })
        }`,
      },
    ],
    tests,
  },
  {
    name: 'canonicalStateKey exposes plaintext Redacted value instead of ephemeral token',
    edits: [
      {
        file: '../src/temporalExploreTypes.ts',
        find: `        return \`#r\${id}\``,
        replace: `        return \`#r:\${inner}\``,
      },
    ],
    tests,
  },
  {
    name: 'generate stops refusing invariants',
    edits: [
      {
        file: '../src/temporalGenerate.ts',
        find: `options, 'Temporal.generate', 'refused')`,
        replace: `options, 'Temporal.generate', 'checked')`,
      },
    ],
    tests,
  },
  {
    name: 'reach stops refusing invariants',
    edits: [
      {
        file: '../src/temporalExplore.ts',
        find: `options, 'Temporal.reach', 'refused')`,
        replace: `options, 'Temporal.reach', 'checked')`,
      },
    ],
    tests,
  },
]
