/**
 * Schema-driven value generation and row-78 adversarial injections, broken in turn:
 * `pnpm mutate packages/metakit/test/conformance-values.mutations.ts`.
 */
const tests = ['packages/metakit/test/conformance-values.test.ts']

export default [
  {
    name: 'drops negativeZero injection',
    edits: [
      {
        file: '../src/conformanceValues.ts',
        find: "    { value: -0, shapes: ['negativeZero'] },\n",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'drops nulText injection',
    edits: [
      {
        file: '../src/conformanceValues.ts',
        find: "  { value: 'a\\u0000b', shapes: ['nulText'] },\n",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'skips Schema.is filtering on injected candidates',
    edits: [
      {
        file: '../src/conformanceValues.ts',
        find: '    if (!is(candidate.value)) continue\n',
        replace: '    if (false && !is(candidate.value)) continue\n',
      },
    ],
    tests,
  },
  {
    name: 'collapses -0 into +0 in valueKey',
    edits: [
      {
        file: '../src/conformanceValues.ts',
        find: "    if (Object.is(value, -0)) return 'num:-0'\n",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'swallows Arbitrary.sampleEffect exhaustion',
    edits: [
      {
        file: '../src/conformanceValues.ts',
        find: `    onFailure: err => ({
      values: [],
      error: Option.some(
        \`Arbitrary.sampleEffect exhausted after \${err.discards} discards (\${err.generated} generated, seed \${String(err.seed)})\`,
      ),
    }),`,
        replace: '    onFailure: () => ({ values: [], error: Option.none() }),',
      },
    ],
    tests,
  },
  {
    name: 'swallows Arbitrary.schema compile error',
    edits: [
      {
        file: '../src/conformanceValues.ts',
        find: '    return { values: [], error: Option.some(`Arbitrary.schema failed: ${detail}`) }',
        replace: '    return { values: [], error: Option.none() }',
      },
    ],
    tests,
  },
  {
    name: 'drops numeric check bound injection',
    edits: [
      {
        file: '../src/conformanceValues.ts',
        find: '  for (const bound of numericCheckBounds(ast)) {',
        replace: '  for (const bound of [] as ReadonlyArray<number>) {',
      },
    ],
    tests,
  },
]
