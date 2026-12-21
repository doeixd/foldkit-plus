/**
 * Row 292 D (W12 item 73 (c)): the compiled step and the loaded bundle, each
 * broken in one place where it agrees with the reference step:
 * `pnpm mutate packages/metakit/test/step-readers-conformance.mutations.ts`.
 */
const tests = [
  'packages/metakit/test/step-readers-conformance.test.ts',
  'packages/metakit/test/step-readers-loaded.test.ts',
]
const writtenCheck = '../src/loweredWrittenCheck.ts'
const loadable = '../src/bundleLoadable.ts'
const load = '../src/interpreterLoad.ts'

export default [
  {
    name: "the compiled step's check of a number reads its type and not its rules",
    edits: [
      {
        file: writtenCheck,
        find: "    case 'Number':\n      return typeof value === 'number' && every(check.rules, rule => obeys(rule, value))",
        replace: "    case 'Number':\n      return typeof value === 'number'",
      },
    ],
    tests,
  },
  {
    name: "the compiled step's check of a literal set takes any value",
    edits: [
      {
        file: writtenCheck,
        find: '      return some(check.values, each => each === value) ? undefined : []',
        replace: '      return undefined',
      },
    ],
    tests,
  },
  {
    name: "a received bundle's input check is not the receiver's Schema",
    edits: [
      {
        file: loadable,
        find: 'accepts: { input: checkOf(options.env.input), supplied: checkOf(options.env.supplied) },',
        replace:
          "accepts: { input: { _tag: 'Anything' }, supplied: checkOf(options.env.supplied) },",
      },
    ],
    tests,
  },
  {
    name: "a written bundle's input check is the supplied one's",
    edits: [
      {
        file: loadable,
        find: "transition.accepts.input, 'input'),",
        replace: "transition.accepts.supplied, 'input'),",
      },
    ],
    tests,
  },
  {
    name: "a loaded write lands at its target's first segment",
    edits: [
      {
        file: load,
        find: '      target: write.target,',
        replace: '      target: write.target.slice(0, 1),',
      },
    ],
    tests,
  },
]
