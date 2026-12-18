/**
 * Mutations proving W12 item 67's differential law and round-trip laws can
 * fail: each breaks one reader, the reference, the plan's write, or the law's
 * own shape draw, and the law must go red.
 *
 * Run: `pnpm mutate packages/metakit/test/item67-law.mutations.ts`
 */
const tests = ['packages/metakit/test/item67-law.test.ts']

export default [
  {
    name: 'a kept pipeline starts its fold without the outer environment',
    edits: [
      {
        file: '../src/keptPipeline.ts',
        find: '      fold: initFold(fp.fold, currentEntries, outerEnv),',
        replace: '      fold: initFold(fp.fold, currentEntries, undefined),',
      },
    ],
    tests,
  },
  {
    name: 'Visible publishes null where a kept pipeline answered',
    edits: [
      {
        file: '../src/journalVisibleKept.ts',
        find: "      if (outcome._tag === 'Value') {\n        putOwn(out, k, outcome.value)",
        replace: "      if (outcome._tag === 'Value') {\n        putOwn(out, k, null)",
      },
    ],
    tests,
  },
  {
    name: 'evaluation stops refusing a NaN inside a record an equality reads',
    edits: [
      {
        file: '../src/nodeText.ts',
        find: 'in a set or list` })\n    }\n    return Number.isNaN(value) ? unordered(at) : undefined',
        replace: 'in a set or list` })\n    }\n    return undefined',
      },
    ],
    tests,
  },
  {
    name: "the plan's write stores a logical null verbatim at an Option place",
    edits: [
      {
        file: '../src/pathSchema.ts',
        find: '    if (value === null) return prevIsOpt && prevInner === null ? previous : Option.none()',
        replace: '    if (value === null) return null',
      },
    ],
    tests,
  },
  {
    name: 'the law stops drawing the twin-Schema shape',
    edits: [
      {
        file: 'support/holdLawCases.ts',
        find: '      shapes: [holdShapes.twinSchemas],',
        replace: '      shapes: [],',
      },
    ],
    tests,
  },
]
