/**
 * Mutation spec for the wire of a step's refusals (#890):
 * `pnpm mutate packages/metakit/test/why-wire.mutations.ts`.
 * A compile-time check (the wire covers `Why`) cannot be mutated here: the
 * runtime tests below are what stay red when the wire loses a variant or a stage.
 */
const tests = ['packages/metakit/test/why-wire.test.ts']

export default [
  {
    name: 'the wire loses the Evaluation variant',
    edits: [
      {
        file: '../src/historyWire.ts',
        find: "  Schema.TaggedStruct('Evaluation', { reason: RefusalReasonSchema, at: Schema.String }),\n",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'the wire loses the State variant',
    edits: [
      {
        file: '../src/historyWire.ts',
        find: "  Schema.TaggedStruct('State', { at: Schema.Array(SegmentWire) }),\n",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'the checking stages lose Written',
    edits: [
      {
        file: '../src/transitionStep.ts',
        find: `  'State',
  'Written',
] as const satisfies ReadonlyArray<StepStage>`,
        replace: `  'State',
] as const satisfies ReadonlyArray<StepStage>`,
      },
    ],
    tests,
  },
  {
    name: 'a step-one stage is no longer one: its refusal keeps a place',
    edits: [
      {
        file: '../src/historyWire.ts',
        find: 'StepOneStages.some(each => each === stage)',
        replace: 'false',
      },
    ],
    tests,
  },
]
