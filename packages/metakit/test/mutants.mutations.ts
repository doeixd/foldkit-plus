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
        find: 'if (mutants.length >= maxMutants) {',
        replace: 'if (false && mutants.length >= maxMutants) {',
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
    name: 'mutantKinds: break Redacted scrubbing in scrubRedacted',
    edits: [
      {
        file: '../src/mutantKinds.ts',
        find: "if (Redacted.isRedacted(value)) return '<redacted>'",
        replace: 'if (Redacted.isRedacted(value)) return Redacted.value(value)',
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
        find: 'if (info === undefined || info.absent.undefined || absenceOf(info.ast).forms.undefined) {',
        replace: 'if (info === undefined) {',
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
        find: 'k.caught > 0 || (k.notReaching > 0 && k.declined === 0 && k.invalid === 0 && k.missed === 0),',
        replace: 'k.caught > 0 || k.declined > 0 || k.notReaching > 0,',
      },
    ],
    tests: ['packages/metakit/test/mutants.test.ts'],
  },
]
