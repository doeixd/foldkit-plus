const verifyFile = '../src/toolingVerify.ts'
const witnessFile = '../src/toolingVerifyWitness.ts'
const scrubFile = '../src/valueScrub.ts'
const diffFile = '../src/prove/diffDirection.ts'
const diffKindsFile = '../src/prove/diffDirectionKinds.ts'
const tests = ['packages/metakit/test/tooling-verify.test.ts']

export default [
  {
    name: 'verify clamps totalTimeoutMs and sets timedOut when remaining <= 0',
    edits: [
      {
        file: verifyFile,
        find: '      if (remaining <= 0) {\n        state.timedOut = true\n        return Option.none()\n      }',
        replace:
          '      if (false) {\n        state.timedOut = true\n        return Option.none()\n      }',
      },
    ],
    tests,
  },
  {
    name: 'verify reports exitCode 1 when ok is false',
    edits: [
      {
        file: verifyFile,
        find: 'exitCode: ok ? 0 : 1,',
        replace: 'exitCode: 0,',
      },
    ],
    tests,
  },
  {
    name: 'claimFails treats Unimplemented as failing under strict mode',
    edits: [
      {
        file: witnessFile,
        find: '    Unimplemented: () => strict,',
        replace: '    Unimplemented: () => false,',
      },
    ],
    tests,
  },
  {
    name: 'scrubWitnessReport rebuilds reproducer from scrubbed JSON instead of forwarding raw report.reproducer',
    edits: [
      {
        file: scrubFile,
        find: '    reproducer: `Transition.run(${tag}, ${safeJsonStringify(before, 0)}, ${safeJsonStringify(input, 0)})`,',
        replace: '    reproducer: report.reproducer,',
      },
    ],
    tests,
  },
  {
    name: 'scrubFlatWitness masks paths at or beneath Schema.Redacted leaves',
    edits: [
      {
        file: scrubFile,
        find: '    out[key] = maskRedactedPaths(sanitizeForJson(value), segments, redactedPaths)',
        replace: '    out[key] = sanitizeForJson(value)',
      },
    ],
    tests,
  },
  {
    name: 'scrubFlatWitness prints a path whose slice has no Schema in scope',
    edits: [{ file: scrubFile, find: '    if (!known(segments)) {', replace: '    if (false) {' }],
    tests: ['packages/metakit/test/printers-matchers.test.ts'],
  },
  {
    name: 'dischargeWalkObligations sets allowedReason only when strictWalks is false',
    edits: [
      {
        file: witnessFile,
        find: "          allowedReason: strictWalks ? Option.none() : Option.some('walk-obligation'),",
        replace: "          allowedReason: Option.some('walk-obligation'),",
      },
    ],
    tests,
  },
  {
    name: 'dischargeWalkObligations discharges walk obligations using verified histories',
    edits: [
      {
        file: witnessFile,
        find: '      if (Temporal.undischarged([walkObl], [d]).length === 0) {',
        replace: '      if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'diffDirection clamps totalTimeoutMs when remaining <= 0',
    edits: [
      {
        file: diffFile,
        find: '    if (remaining <= 0) return Option.none()',
        replace: '    if (false) return Option.none()',
      },
    ],
    tests,
  },
  {
    name: 'diffDirection classifies TransitionContract requires clauses',
    edits: [
      {
        file: diffKindsFile,
        find: "    return { id, kind: 'transition-spec' as const, direction: requiresDir, details }",
        replace: "    return unsupportedEntry(id, 'transition-spec', 'transition-spec-disabled')",
      },
    ],
    tests,
  },
  {
    name: 'diffDirection classifies Policy shared rules',
    edits: [
      {
        file: diffKindsFile,
        find: '    const sharedRules = Object.keys(before.rules)\n      .filter(r => Object.hasOwn(after.rules, r))\n      .sort(byCodeUnits)',
        replace: '    const sharedRules: Array<string> = []',
      },
    ],
    tests,
  },
  {
    name: 'diffDirection classifies typed Relation via schemaDirection',
    edits: [
      {
        file: diffKindsFile,
        find: '    const fromDir = yield* budget.schemaDirection(before.from, after.from)\n    const toDir = yield* budget.schemaDirection(before.to, after.to)',
        replace:
          "    const fromDir = unknownDirection('disabled')\n    const toDir = unknownDirection('disabled')",
      },
    ],
    tests,
  },
]
