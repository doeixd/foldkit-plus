/**
 * TypeScript implementation mutants proving Bridge A (`tla-conformance.test.ts`)
 * fails when real MetaKit `Transition.step` / `StepOrder` diverges from
 * `StepStages.tla` (Row 299 / W12 item 81, Pillar 3 Bridge A).
 *
 * Run: `pnpm mutate packages/metakit/test/tla-conformance.mutations.ts`
 */
const tests = ['packages/metakit/test/tla-conformance.test.ts']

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
    tests,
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
    tests,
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
    tests,
  },
]
