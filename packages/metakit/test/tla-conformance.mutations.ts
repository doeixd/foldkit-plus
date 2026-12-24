/**
 * TypeScript implementation mutants proving Bridge A (`tla-conformance*.test.ts`)
 * fails when the real step order, evidence cache or journal diverges from its
 * model (Row 299 / W12 item 81, Pillar 3 Bridge A).
 *
 * Run: `pnpm mutate packages/metakit/test/tla-conformance.mutations.ts`
 */
const stepTests = ['packages/metakit/test/tla-conformance-step.test.ts']
const tests = ['packages/metakit/test/tla-conformance.test.ts']
const journal = ['packages/metakit/test/tla-conformance-journal.test.ts']

export default [
  {
    name: 'Bridge A: StepOrder checks Supplied before Input',
    edits: [
      {
        file: '../src/writeStepOrder.ts',
        find: "export const StepOrder = [\n  'Input',\n  'Supplied',",
        replace: "export const StepOrder = [\n  'Supplied',\n  'Input',",
      },
    ],
    tests: stepTests,
  },
  {
    name: 'Bridge A: StepOrder checks Guard before State',
    edits: [
      {
        file: '../src/writeStepOrder.ts',
        find: "  'State',\n  'Guard',",
        replace: "  'Guard',\n  'State',",
      },
    ],
    tests: stepTests,
  },
  {
    name: 'Bridge A: StepOrder runs Writes before WriteValues (skipping Evaluation before Unwritable)',
    edits: [
      {
        file: '../src/writeStepOrder.ts',
        find: "  'WriteValues',\n  'EmitValues',\n  'Writes',",
        replace: "  'Writes',\n  'WriteValues',\n  'EmitValues',",
      },
    ],
    tests: stepTests,
  },
  {
    name: 'Bridge A: lose committed state',
    edits: [
      {
        file: '../src/transitionStep.ts',
        find: 'return Result.succeed({ state: nextState, emitted })',
        replace: 'return Result.succeed({ state, emitted })',
      },
    ],
    tests: stepTests,
  },
  {
    name: 'Bridge A: copy unchanged state on a no-op',
    edits: [
      {
        file: '../src/transitionStep.ts',
        find: 'return Result.succeed({ state: nextState, emitted })',
        replace: 'return Result.succeed({ state: { ...nextState }, emitted })',
      },
    ],
    tests: stepTests,
  },
  {
    name: 'Bridge A: lose committed emissions',
    edits: [
      {
        file: '../src/transitionStep.ts',
        find: 'return Result.succeed({ state: nextState, emitted })',
        replace: 'return Result.succeed({ state: nextState, emitted: [] })',
      },
    ],
    tests: stepTests,
  },
  {
    name: 'Bridge A: snapshotProofRequest keeps caller facts array live instead of copying',
    edits: [
      {
        file: '../src/prove/evidence.ts',
        find: '    for (let i = 0; i < len; i++) {\n      copied.push(snapshotFact(rawFacts[i]!))\n    }\n    facts = Object.freeze(copied)',
        replace: '    facts = rawFacts',
      },
    ],
    tests,
  },
  {
    name: 'Bridge A: Prove.machine keys a proof without the facts it assumed',
    edits: [
      {
        file: '../src/prove/machine.ts',
        find: ': { factAssumptions: factAssumptionsKey(options.facts) }),',
        replace: ': {}),',
      },
    ],
    tests,
  },
  {
    name: 'Bridge A: Prove.machine reads the caller options when it runs',
    edits: [
      {
        file: '../src/prove/machine.ts',
        find: '  const options = snapshotProofRequest(rawOptions)',
        replace: '  const options = rawOptions ?? snapshotProofRequest()',
      },
    ],
    tests,
  },
  {
    name: 'Bridge A: Journal.compact drops nothing',
    edits: [
      {
        file: '../src/journalOps.ts',
        find: '    if (Option.isSome(dropBefore)) {',
        replace: '    if (Option.isSome(dropBefore) && false) {',
      },
    ],
    tests: journal,
  },
  {
    name: 'Bridge A: Journal commits a refused entry the policy says to drop',
    edits: [
      {
        file: '../src/journalOps.ts',
        find: 'Result.isFailure(stepped.result) && !log.policy.keepRefused',
        replace: 'Result.isFailure(stepped.result) && false',
      },
    ],
    tests: journal,
  },
  {
    name: 'Bridge A: Journal.compact passes a migration nobody accepted',
    edits: [
      {
        file: '../src/journalCompact.ts',
        find: ' && !includes(accepted, index)',
        replace: ' && accepted.length < 0',
      },
    ],
    tests: journal,
  },
  {
    name: 'Bridge A: Journal.compact drops a segment the next does not follow from',
    edits: [
      {
        file: '../src/journalCompact.ts',
        find: 'if (Option.isSome(parted)) return yield* refuse(next.index, parted.value)',
        replace: 'void parted',
      },
    ],
    tests: journal,
  },
]
