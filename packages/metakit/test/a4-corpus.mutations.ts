/**
 * The conformance corpus (W4 step A4), broken in turn:
 * `pnpm mutate packages/metakit/test/a4-corpus.mutations.ts`.
 */
const tests = ['packages/metakit/test/a4-corpus.test.ts']

export default [
  {
    name: 'a guard not met is recorded as a refused step',
    edits: [
      {
        file: '../src/conformanceVectors.ts',
        find: "Guard: (): BundleOutcome => ({ step: 'guard' }),",
        replace: "Guard: (): BundleOutcome => ({ step: 'refused', reason: 'unmatched' }),",
      },
    ],
    tests,
  },
  {
    name: 'a refused guard is recorded as a refused write',
    edits: [
      {
        file: '../src/conformanceVectors.ts',
        find: "GuardRefused: ({ refusal }): BundleOutcome => ({ step: 'guard', refused: refusal.reason }),",
        replace:
          "GuardRefused: ({ refusal }): BundleOutcome => ({ step: 'refused', reason: refusal.reason }),",
      },
    ],
    tests,
  },
  {
    name: 'a refused write is recorded as a refused guard',
    edits: [
      {
        file: '../src/conformanceVectors.ts',
        find: "Evaluation: ({ refusal }): BundleOutcome => ({ step: 'refused', reason: refusal.reason }),",
        replace:
          "Evaluation: ({ refusal }): BundleOutcome => ({ step: 'guard', refused: refusal.reason }),",
      },
    ],
    tests,
  },
  {
    name: "a write's value is read from the state before the step",
    edits: [
      {
        file: '../src/conformanceVectors.ts',
        find: 'scalar(readSegments(state, target), `the write to ${format(target)}`)',
        replace: "scalar(readSegments(at('state'), target), `the write to ${format(target)}`)",
      },
    ],
    tests,
  },
  {
    name: 'a host takes text outside its literals',
    edits: [
      {
        file: '../src/conformanceVectors.ts',
        find: 'return slot.literals === undefined || slot.literals.includes(value)',
        replace: 'return true',
      },
    ],
    tests,
  },
  {
    name: 'decoding a bundle skips the fingerprint check',
    edits: [
      {
        file: '../src/bundleDecode.ts',
        find: 'if (recomputed !== bundle.fingerprint) {',
        replace: 'if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'the corpus leaves out the generated calls holding a lone surrogate',
    edits: [
      {
        file: './corpus/build.ts',
        find: '      surrogateSlots(encoded.success, environments),\n',
        replace: '      [],\n',
      },
    ],
    tests,
  },
  {
    name: 'a host takes text holding a lone surrogate',
    edits: [
      {
        file: '../src/conformanceVectors.ts',
        find: 'const inadmissible = inadmissibleText(value)',
        replace: 'const inadmissible = inadmissibleText(value.toWellFormed())',
      },
    ],
    tests,
  },
  {
    name: 'the corpus leaves out the arms of different kinds',
    edits: [
      {
        file: './corpus/build.ts',
        find: '  drawn.drew(shapes.mixedArms)\n',
        replace: '',
      },
    ],
    tests,
  },
]
