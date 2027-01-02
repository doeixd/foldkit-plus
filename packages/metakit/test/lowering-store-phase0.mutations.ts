/**
 * Phase 0 prerequisites for W12 item 54, broken in turn:
 * `pnpm mutate packages/metakit/test/lowering-store-phase0.mutations.ts`
 * checks that a test fails for every one.
 */
const tests = ['packages/metakit/test/lowering-store-phase0.test.ts']

export default [
  {
    name: 'machineExecutable omits arm visibility from metakit/machine@4 payload',
    edits: [
      {
        file: '../src/definitionHash.ts',
        find: 'hash => [tag, hash, armVisibility(transition)] as const,',
        replace: 'hash => [tag, hash] as const,',
      },
    ],
    tests,
  },
  {
    name: 'armVisibility treats internal arms as client',
    edits: [
      {
        file: '../src/definitionHash.ts',
        find: "  if (isInternalArm(arm)) return 'internal'",
        replace: "  if (false && isInternalArm(arm)) return 'internal'",
      },
    ],
    tests,
  },
  {
    name: 'armVisibility treats answer arms as client',
    edits: [
      {
        file: '../src/definitionHash.ts',
        find: "  if (isAnswerArm(arm)) return 'answer'",
        replace: "  if (false && isAnswerArm(arm)) return 'answer'",
      },
    ],
    tests,
  },
  {
    name: 'lowerMachine skips sorting arms by code units',
    edits: [
      {
        file: '../src/compileLower.ts',
        find: `  const entries = Object.entries(machine.transitions)
    .filter(([, transition]) => !clientOnly || isClientArm(transition))
    .sort(([a], [b]) => byCodeUnits(a, b))`,
        replace: `  const entries = Object.entries(machine.transitions).filter(
    ([, transition]) => !clientOnly || isClientArm(transition),
  )`,
      },
    ],
    tests,
  },
  {
    name: 'Prove.machine omits factAssumptions from EvidenceStore key',
    edits: [
      {
        file: '../src/prove/machine.ts',
        find: `          ...(options?.facts === undefined || options.facts.length === 0
            ? {}
            : { factAssumptions: factAssumptionsKey(options.facts) }),`,
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'Prove.fn omits factAssumptions from EvidenceStore key',
    edits: [
      {
        file: '../src/prove/fn.ts',
        find: `        ...(options?.facts === undefined || options.facts.length === 0
          ? {}
          : { factAssumptions: factAssumptionsKey(options.facts) }),`,
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'solverKey omits front identity from EvidenceStore key',
    edits: [
      {
        file: '../src/prove/evidence.ts',
        find: '      assumptions: { ...subject.assumptions, front },',
        replace: '      assumptions: subject.assumptions,',
      },
    ],
    tests,
  },
  {
    name: 'Prove.machine omits options.front from ProofSubject',
    edits: [
      {
        file: '../src/prove/machine.ts',
        find: '          ...(options?.front === undefined ? {} : { front: options.front }),',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'Prove.fn omits options.front from ProofSubject',
    edits: [
      {
        file: '../src/prove/fn.ts',
        find: '        ...(options?.front === undefined ? {} : { front: options.front }),',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'Prove.changeDecider omits options.front from ProofSubject',
    edits: [
      {
        file: '../src/prove/change.ts',
        find: '  ...(front === undefined ? {} : { front }),',
        replace: '',
      },
    ],
    tests,
  },
]
