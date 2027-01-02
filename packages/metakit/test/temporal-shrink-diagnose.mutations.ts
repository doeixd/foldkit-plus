/**
 * Mutation spec for W12 Item 16 Phase 3 & Phase 4:
 * `pnpm mutate packages/metakit/test/temporal-shrink-diagnose.mutations.ts`.
 */
const tests = ['packages/metakit/test/temporal-shrink-diagnose.test.ts']

export default [
  {
    name: 'shrink drops maxShrinkSteps budget enforcement',
    edits: [
      {
        file: '../src/temporalShrink.ts',
        find: `        if (stepsUsed >= maxShrinkSteps) {
          exhausted = true
          return Option.none()
        }`,
        replace: `        if (false) {
          exhausted = true
          return Option.none()
        }`,
      },
    ],
    tests,
  },
  {
    name: 'shrink defaults preserveStart to false instead of true',
    edits: [
      {
        file: '../src/temporalShrink.ts',
        find: `  const preserveStart = options?.preserveStart ?? true`,
        replace: `  const preserveStart = options?.preserveStart ?? false`,
      },
    ],
    tests,
  },
  {
    name: 'shrink disables Phase 2 ddmin entry deletion',
    edits: [
      {
        file: '../src/temporalShrink.ts',
        find: `    while (chunkSize >= 1 && bestCommands.length > minEntries && !exhausted) {`,
        replace: `    while (false && chunkSize >= 1 && bestCommands.length > minEntries && !exhausted) {`,
      },
    ],
    tests,
  },
  {
    name: 'shrink disables Phase 3 start advancement when preserveStart is false',
    edits: [
      {
        file: '../src/temporalShrink.ts',
        find: `    if (!preserveStart && bestCommands.length > minEntries && !exhausted) {`,
        replace: `    if (false && !preserveStart && bestCommands.length > minEntries && !exhausted) {`,
      },
    ],
    tests,
  },
  {
    name: 'shrink skips Phase 4 input value shrinking',
    edits: [
      {
        file: '../src/temporalShrink.ts',
        find: `      yield* shrinkSlot('input', tr.inputSchema)`,
        replace: `      // skipped input shrinking`,
      },
    ],
    tests,
  },
  {
    name: 'shrink skips Phase 4 supplied value shrinking',
    edits: [
      {
        file: '../src/temporalShrink.ts',
        find: `      yield* shrinkSlot('supplied', tr.suppliedSchema)`,
        replace: `      // skipped supplied shrinking`,
      },
    ],
    tests,
  },
  {
    name: 'diagnose skips reachable Defect upgrade',
    edits: [
      {
        file: '../src/temporalDiagnose.ts',
        find: `      if (Option.isSome(defectWitness)) {
        arms.push(ArmDiagnosis.Defect({ arm: tag, witness: defectWitness.value }))
        continue
      }`,
        replace: `      if (false && Option.isSome(defectWitness)) {
        arms.push(ArmDiagnosis.Defect({ arm: tag, witness: defectWitness.value }))
        continue
      }`,
      },
    ],
    tests,
  },
  {
    name: 'diagnose format leaks unredacted before via raw JSON.stringify',
    edits: [
      {
        file: '../src/temporalDiagnose.ts',
        find: `              \`  before: \${JSON.stringify(encodeRedactedState(before))}\`,`,
        replace: `              \`  before: \${JSON.stringify(before)}\`,`,
      },
    ],
    tests,
  },
  {
    name: 'diagnose format reports exhaustive walk even when BFS was bounded',
    edits: [
      {
        file: '../src/temporalDiagnose.ts',
        find: `    const reachabilityNote =
      stats.exhausted && stats.exhaustiveInputs
        ? 'unreachable (exhaustive walk)'
        : 'not reached within bounds'`,
        replace: `    const reachabilityNote = 'unreachable (exhaustive walk)'`,
      },
    ],
    tests,
  },
  {
    name: 'synthesizeCandidates drops NumericRange candidate family',
    edits: [
      {
        file: '../src/temporalDiagnoseFacts.ts',
        find: `      if (typeof b !== 'number' || !Number.isFinite(b) || b < min || b > max) {`,
        replace: `      if (false && (typeof b !== 'number' || !Number.isFinite(b) || b < min || b > max)) {`,
      },
    ],
    tests,
  },
  {
    name: 'synthesizeCandidates drops ObservedValues candidate family',
    edits: [
      {
        file: '../src/temporalDiagnoseFacts.ts',
        find: `    if (!tooMany && !distinct.some(d => sameAnswer(d, leaf.beforeVal))) {`,
        replace: `    if (false && !tooMany && !distinct.some(d => sameAnswer(d, leaf.beforeVal))) {`,
      },
    ],
    tests,
  },
  {
    name: 'synthesizeCandidates drops FieldPair equal relation',
    edits: [
      {
        file: '../src/temporalDiagnoseFacts.ts',
        find: `      const allEqual = left.reached.every((a, k) => sameAnswer(a, right.reached[k]))
      if (allEqual && !sameAnswer(left.beforeVal, right.beforeVal)) {`,
        replace: `      const allEqual = left.reached.every((a, k) => sameAnswer(a, right.reached[k]))
      if (false && allEqual && !sameAnswer(left.beforeVal, right.beforeVal)) {`,
      },
    ],
    tests,
  },
  {
    name: 'synthesizeCandidates drops FieldPair lte relation',
    edits: [
      {
        file: '../src/temporalDiagnoseFacts.ts',
        find: `        if (lNums.every((a, k) => a <= rNums[k]!) && (!bothBeforeFinite || bL > bR)) {`,
        replace: `        if (false && lNums.every((a, k) => a <= rNums[k]!) && (!bothBeforeFinite || bL > bR)) {`,
      },
    ],
    tests,
  },
]
