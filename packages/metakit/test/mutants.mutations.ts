export default [
  {
    name: 'mutantExpr: skip Node.Rows where traversal',
    edits: [
      {
        file: '../src/mutantExpr.ts',
        find: 'if (Option.isSome(rows.where)) {',
        replace: 'if (false && Option.isSome(rows.where)) {',
      },
    ],
    tests: ['packages/metakit/test/mutants.test.ts'],
  },
  {
    name: 'mutantExpr: drop safe-integer check on mutate-number-literal',
    edits: [
      {
        file: '../src/mutantExpr.ts',
        find: 'if (Number.isFinite(next) && (!isInt || Number.isSafeInteger(next))) {',
        replace: 'if (Number.isFinite(next)) {',
      },
    ],
    tests: ['packages/metakit/test/mutants.test.ts'],
  },
  {
    name: 'mutantExpr: drop Node.key syntactic deduplication',
    edits: [
      {
        file: '../src/mutantExpr.ts',
        find: 'if (seenKeys.has(k)) return',
        replace: 'if (false && seenKeys.has(k)) return',
      },
    ],
    tests: ['packages/metakit/test/mutants.test.ts'],
  },
  {
    name: 'mutantExpr: drop maxMutants cap enforcement',
    edits: [
      {
        file: '../src/mutantExpr.ts',
        find: 'const kept = sampleCapped(mutants, maxMutants, seed, m => m.kind)',
        replace: 'const kept = mutants',
      },
    ],
    tests: ['packages/metakit/test/mutants.test.ts'],
  },
  {
    name: 'mutantExpr: drop num.mul to 4-arg num.div swap',
    edits: [
      {
        file: '../src/mutantExpr.ts',
        find: "Node.Lit({ value: 'toward-zero' }),",
        replace: "Node.Lit({ value: 'bad-mode' }),",
      },
    ],
    tests: ['packages/metakit/test/mutants.test.ts'],
  },
  {
    name: 'a mutant report prints a runtime Redacted value in clear',
    edits: [
      {
        file: '../src/valueJson.ts',
        find: "import { Option } from 'effect'",
        replace: "import { Option, Redacted } from 'effect'",
      },
      {
        file: '../src/valueJson.ts',
        find: 'if (isEffectRedacted(value)) return REDACTED_MARKER',
        replace: 'if (isEffectRedacted(value)) return Redacted.value(value)',
      },
    ],
    tests: ['packages/metakit/test/mutants.test.ts'],
  },
  {
    name: 'mutantReport: credit kills from histories that failed on original baseline',
    edits: [
      {
        file: '../src/mutantReport.ts',
        find: 'if (failedSet.has(i)) continue',
        replace: 'if (false && failedSet.has(i)) continue',
      },
    ],
    tests: ['packages/metakit/test/mutants.test.ts'],
  },
  {
    name: 'mutantEquivalence: conflate false and null guard at full fidelity',
    edits: [
      {
        file: '../src/mutantEquivalence.ts',
        find: "fidelity === 'full'\n        ? exactEq(t1.when.node, t2.when.node)\n        : exactEq(isTrue(t1.when.node), isTrue(t2.when.node))",
        replace: 'exactEq(isTrue(t1.when.node), isTrue(t2.when.node))',
      },
    ],
    tests: ['packages/metakit/test/mutants.test.ts'],
  },
  {
    name: 'mutantEquivalence: skip set-abstraction guard in proveExprEquivalent',
    edits: [
      {
        file: '../src/mutantEquivalence.ts',
        find: 'if (usesSetAbstractedOp(original.node) || usesSetAbstractedOp(mutant.node)) {',
        replace:
          'if (false && (usesSetAbstractedOp(original.node) || usesSetAbstractedOp(mutant.node))) {',
      },
      {
        file: '../src/mutantEquivalence.ts',
        find: 'if (usesSetAbstractedOp(e1) || usesSetAbstractedOp(e2)) {',
        replace: 'if (false && (usesSetAbstractedOp(e1) || usesSetAbstractedOp(e2))) {',
      },
    ],
    tests: ['packages/metakit/test/mutants.test.ts'],
  },
  {
    name: 'mutantEquivalence: skip undefined-admitting check on drop-write',
    edits: [
      {
        file: '../src/mutantEquivalence.ts',
        find: '            info.absent.undefined ||\n            absenceOf(info.ast).declaresUndefined\n',
        replace: '            false\n',
      },
    ],
    tests: ['packages/metakit/test/mutants.test.ts'],
  },
  {
    name: 'mutantEquivalence: allow drop-ensures to pass equivalence check',
    edits: [
      {
        file: '../src/mutantEquivalence.ts',
        find: 'if (Option.isSome(t1.ensures) !== Option.isSome(t2.ensures)) {',
        replace: 'if (false && Option.isSome(t1.ensures) !== Option.isSome(t2.ensures)) {',
      },
    ],
    tests: ['packages/metakit/test/mutants.test.ts'],
  },
  {
    name: 'mutantCalibrate: treat Declined kind as ok',
    edits: [
      {
        file: '../src/mutantCalibrate.ts',
        find: 'if (Option.isSome(k.notReachingReason) && k.declined + k.invalid + k.missed === 0) {',
        replace:
          'if (k.declined > 0) claim.compared(at)\n    if (Option.isSome(k.notReachingReason)) {',
      },
    ],
    tests: ['packages/metakit/test/mutants.test.ts'],
  },
  {
    name: 'mutantEquivalence: H1 allow lone-surrogate / U+FFFD collapse in Z3',
    edits: [
      {
        file: '../src/mutantEquivalenceGoals.ts',
        find: "const isUnclearText = (s: string): boolean => Node.wellFormed(s) !== s || s.includes('\\uFFFD')",
        replace: 'const isUnclearText = (_s: string): boolean => false',
      },
    ],
    tests: ['packages/metakit/test/mutants.test.ts'],
  },
  {
    name: 'mutantEquivalence: H2 omit Sets.of deduplicates flag on writes',
    edits: [
      {
        file: '../src/mutantEquivalenceGoals.ts',
        find: 'return deduplicates\n      ? { target: w.target, value, deduplicates: true }\n      : { target: w.target, value }',
        replace: 'return { target: w.target, value }',
      },
    ],
    tests: ['packages/metakit/test/mutants.test.ts'],
  },
  {
    name: 'mutantEquivalence: H3 skip input/supplied/carried Schema matching',
    edits: [
      {
        file: '../src/mutantEquivalence.ts',
        find: 'if (!sameTransitionSchemas(t1, t2)) {',
        replace: 'if (false && !sameTransitionSchemas(t1, t2)) {',
      },
    ],
    tests: ['packages/metakit/test/mutants.test.ts'],
  },
  {
    name: 'mutantEquivalence: H4 skip carried owner guard when writesDiffer',
    edits: [
      {
        file: '../src/mutantEquivalence.ts',
        find: 'if (t1.carried.length > 0 || t2.carried.length > 0) {',
        replace: 'if (false && (t1.carried.length > 0 || t2.carried.length > 0)) {',
      },
      {
        file: '../src/mutantEquivalenceGoals.ts',
        find: 'if (carried.length > 0) {',
        replace: 'if (false && carried.length > 0) {',
      },
    ],
    tests: ['packages/metakit/test/mutants.test.ts'],
  },
  {
    name: 'mutantEquivalence: every value that holds an Option, a keyed list or a set is stopped',
    edits: [
      {
        file: '../src/mutantEquivalenceGoals.ts',
        find: 'Option.exists(compileHoldPlan(stateSchema.ast, w.target), held => !held.hasKeyedOrSet),',
        replace: 'Option.isSome(compileHoldPlan(stateSchema.ast, w.target)),',
      },
    ],
    tests: ['packages/metakit/test/mutants.test.ts'],
  },
  {
    name: 'prove: a field built as an Option is not refused by name',
    edits: [
      {
        file: '../src/prove/transition.ts',
        find: 'if (spec?.option === true && !absenceOf(info.ast).isOption) {',
        replace: 'if (false) {',
      },
    ],
    tests: ['packages/metakit/test/mutants.test.ts'],
  },
  {
    name: 'prove: a literal that is no scalar reads as null',
    edits: [
      {
        file: '../src/prove/lowerTerms.ts',
        find: '    if (value === null || value === undefined) {',
        replace: "    if (value === null || value === undefined || typeof value === 'object') {",
      },
    ],
    tests: ['packages/metakit/test/mutants.test.ts'],
  },
  {
    name: 'mutantEquivalence: every write with a plan is taken for one of an Option',
    edits: [
      {
        file: '../src/mutantEquivalenceGoals.ts',
        find: 'Option.exists(compileHoldPlan(stateSchema.ast, w.target), held => !held.hasKeyedOrSet),',
        replace: 'w.optionHold !== undefined,',
      },
    ],
    tests: ['packages/metakit/test/mutants.test.ts'],
  },
  {
    name: 'mutantEquivalence: an Option is looked for at the written place alone',
    edits: [
      {
        file: '../src/mutantEquivalenceGoals.ts',
        find: 'Option.exists(compileHoldPlan(stateSchema.ast, w.target), held => !held.hasKeyedOrSet),',
        replace: 'w.optionHold?.holdsOption === true,',
      },
    ],
    tests: ['packages/metakit/test/mutants.test.ts'],
  },
  {
    name: 'mutantEquivalence: a write of an Option is let through when writesDiffer',
    edits: [
      {
        file: '../src/mutantEquivalenceGoals.ts',
        find: 'Option.exists(compileHoldPlan(stateSchema.ast, w.target), held => !held.hasKeyedOrSet),',
        replace: 'false,',
      },
    ],
    tests: ['packages/metakit/test/mutants.test.ts'],
  },
  {
    name: 'mutantEquivalence: writes both sides make are not compared',
    edits: [
      {
        file: '../src/mutantEquivalence.ts',
        find: 'stepGoals.push(exactEq(v1, v2, isDistinctSet))',
        replace: '',
      },
    ],
    tests: ['packages/metakit/test/mutants.test.ts'],
  },
  {
    name: 'mutantEquivalence: M1 drop Tier 3 refused goals when writesDiffer',
    edits: [
      {
        file: '../src/mutantEquivalence.ts',
        find: '          ...g1.refused.map(neverTaken),\n          ...g2.refused.map(neverTaken),',
        replace: '',
      },
    ],
    tests: ['packages/metakit/test/mutants.test.ts'],
  },
  {
    name: 'mutantEquivalence: M2 silently emit 0 goals for non-append keyed list write',
    edits: [
      {
        file: '../src/mutantEquivalenceGoals.ts',
        find: 'throw unsupported(`keyed list write to "${Path.format(target)}" cannot be proved key-distinct`)',
        replace: 'continue',
      },
    ],
    tests: ['packages/metakit/test/mutants.test.ts'],
  },
  {
    name: 'mutantEquivalence: M3 skip strict literal check for nested -0 vs +0',
    edits: [
      {
        file: '../src/mutantEquivalence.ts',
        find: "        sameLitsStrict(e1, e2)\n          ? Verdict.True(Option.some(Verdict.Proved('zone')))\n          : unknown('nested -0 vs +0 literal difference cannot be proved equivalent'),",
        replace: "        Verdict.True(Option.some(Verdict.Proved('zone'))),",
      },
    ],
    tests: ['packages/metakit/test/mutants.test.ts'],
  },
]
