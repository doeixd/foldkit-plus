/**
 * Mutation spec for the printers and the Vitest matchers (row 287 B, #882, #885):
 * `pnpm mutate packages/metakit/test/printers-matchers.mutations.ts`.
 */
const tests = ['packages/metakit/test/printers-matchers.test.ts']
const matchersFile = '../src/vitestMatchers.ts'

export default [
  {
    name: 'toPass judges again instead of reading History.passed',
    edits: [
      {
        file: matchersFile,
        find: 'result(passed(v), () => historyPretty(v)),',
        replace: "result(v.run._tag === 'Agreed', () => historyPretty(v)),",
      },
    ],
    tests,
  },
  {
    name: 'toFindDefect passes on Unknown',
    edits: [
      {
        file: matchersFile,
        find: "result(r._tag === 'Defect' || r._tag === 'StartDefect', () => temporalPretty(r, machine)),",
        replace: 'result(true, () => temporalPretty(r, machine)),',
      },
    ],
    tests,
  },
  {
    name: 'toReach passes on Unreached',
    edits: [
      {
        file: matchersFile,
        find: "result(r._tag === 'Reached', () => temporalPretty(r, machine)),",
        replace: 'result(true, () => temporalPretty(r, machine)),',
      },
    ],
    tests,
  },
  {
    name: 'toBeProved passes on Unknown',
    edits: [
      {
        file: matchersFile,
        find: '    : Verdict.isTrue(subject) && !vacuous(subject)',
        replace: '    : !Verdict.isFalse(subject) && !vacuous(subject)',
      },
    ],
    tests,
  },
  {
    name: 'toBeProved passes a vacuous proof',
    edits: [
      {
        file: matchersFile,
        find: '    : Verdict.isTrue(subject) && !vacuous(subject)',
        replace: '    : Verdict.isTrue(subject)',
      },
    ],
    tests,
  },
  {
    name: 'toBeProved reads report.ok in place of each arm',
    edits: [
      {
        file: matchersFile,
        find: "    ? subject.startChecked &&\n      subject.entries.every(entry => entry.status === 'proved' && !vacuous(entry.verdict))",
        replace: '    ? subject.ok',
      },
    ],
    tests,
  },
  {
    name: 'toBeRefuted passes on Unknown',
    edits: [
      {
        file: matchersFile,
        find: '    : Verdict.isFalse(subject)',
        replace: '    : !Verdict.isTrue(subject)',
      },
    ],
    tests,
  },
  {
    name: '.not is allowed on a matcher whose result can be Unknown',
    edits: [{ file: matchersFile, find: '    if (this.isNot) {', replace: '    if (false) {' }],
    tests,
  },
  {
    name: 'a failed Effect is returned as { pass: false }, which .not would invert',
    edits: [
      {
        file: matchersFile,
        find: '          throw new Error(`[metakit] ${name}: the Effect failed\\n${Cause.pretty(cause)}`)',
        replace: "          return { pass: false, message: () => 'failed' }",
      },
    ],
    tests,
  },
  {
    name: 'Prove.pretty prints a refuted arm without the scrub (#885)',
    edits: [
      {
        file: '../src/provePretty.ts',
        find: '          `  before:   ${safeJsonStringify(scrubbed.witness.before, 0)}`,',
        replace: '          `  before:   ${JSON.stringify(w.before)}`,',
      },
    ],
    tests,
  },
  {
    name: 'a counterexample value with no Schema prints raw',
    edits: [
      {
        file: '../src/valueScrub.ts',
        find: '  if (Option.isNone(schema)) return holdsNothing(value) ? sanitizeForJson(value) : REDACTED_MARKER',
        replace: '  if (Option.isNone(schema)) return sanitizeForJson(value)',
      },
    ],
    tests,
  },
  {
    name: 'a state prints without the machine codec',
    edits: [
      {
        file: '../src/historyPretty.ts',
        find: '    state: value => encodeWith(codecs.stateCodec, value),',
        replace: '    state: value => safeJsonStringify(value, 0),',
      },
    ],
    tests,
  },
  {
    name: 'the printers print values given no machine',
    edits: [
      {
        file: '../src/historyPretty.ts',
        find: '  if (Option.isNone(machine)) return withholding(NO_MACHINE)',
        replace: '  if (false) return withholding(NO_MACHINE)',
      },
    ],
    tests,
  },
  // The census (`value-printers-census.test.ts`) reads source text, which a mutation does not
  // reach; its own first test shows each detector finds a second printer.
]
