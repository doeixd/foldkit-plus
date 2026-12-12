const tests = ['packages/metakit/test/held-fact.test.ts']
const lowering = [
  'packages/metakit/test/held-fact.test.ts',
  'packages/metakit/test/lower.test.ts',
  'packages/metakit/test/lower-option.test.ts',
]
const held = '../src/passes/held.ts'
const pass = '../src/passes/pass.ts'

export default [
  {
    name: 'an annotated definition works a fact out on every call',
    edits: [{ file: pass, find: '      if (known.has(fact)) {', replace: '      if (false) {' }],
    tests,
  },
  {
    name: 'the Held fact reads no plan from the step',
    edits: [
      {
        file: held,
        find: '        recorded => recorded.held,\n      )',
        replace: '        () => HoldPlan.Set({ element: Option.none() }),\n      )',
      },
    ],
    tests: lowering,
  },
  {
    name: 'the Held fact says no write holds anything',
    edits: [
      {
        file: held,
        find: '      const plan = Option.map(\n        Option.fromUndefinedOr(written.holds ?? written.optionHold),',
        replace: '      const plan = Option.map(\n        Option.fromUndefinedOr(written.holds),',
      },
    ],
    tests: lowering,
  },
  {
    name: 'the Held fact says no position of a write may hold an Option',
    edits: [
      {
        file: held,
        find: '      return { options, leaf, insideKeyed: false, holdsSet: astHoldsSet(leaf), plan }',
        replace:
          '      return { options: options.map(() => false), leaf, insideKeyed: false, holdsSet: astHoldsSet(leaf), plan }',
      },
    ],
    tests,
  },
  {
    name: "a machine's Held fact works an arm out on every call",
    edits: [
      {
        file: held,
        find: 'arm: transition => memoized(arms, transition, () => transitionHeld(transition, state)),',
        replace: 'arm: transition => transitionHeld(transition, state),',
      },
    ],
    tests,
  },
  {
    name: 'a lowering reads a Schema itself',
    edits: [
      {
        file: '../src/compileRows.ts',
        find: "import { Option } from 'effect'",
        replace: "import { Option, SchemaAST } from 'effect'\nvoid SchemaAST",
      },
    ],
    tests,
    survives:
      'pnpm mutate edits the modules a test imports, in memory; this test reads the source file from disk and so never sees the edit. Checked by hand on 2026-12-11: the same line written to compileRows.ts on disk turns "compileRows.ts reads no Schema for held forms itself" red',
  },
  {
    name: 'Machine.each holds a row field by a plan of its own, not the one its write carries',
    edits: [
      {
        file: '../src/machineEachFold.ts',
        find: 'own === undefined ? compileHoldPlan',
        replace: 'true ? compileHoldPlan',
      },
      {
        file: '../src/machineEachSubstitute.ts',
        find: '    const hold = write.holds\n',
        replace: '    const hold = undefined\n',
      },
    ],
    tests,
  },
]
