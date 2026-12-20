/**
 * Mutations proving `state-start-cost.test.ts` can fail: the step's copy
 * keeping Effect's shared `None` (never `made`), the check not reading what
 * is known to pass, and a passing copy never recorded as known.
 *
 * Run: `pnpm mutate packages/metakit/test/state-start-cost.mutations.ts`
 */
const tests = ['packages/metakit/test/state-start-cost.test.ts']

export default [
  {
    name: "the step's copy keeps Effect's shared None",
    edits: [
      {
        file: '../src/stateCopyForms.ts',
        find: '    return ours.has(value) ? value : keep(create(noneProto), true, state)',
        replace: '    return Option.none()',
      },
    ],
    tests,
  },
  {
    name: 'a value known to pass is checked again',
    edits: [
      {
        file: '../src/stepCheck.ts',
        find: '  if (known.has(value)) return true',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a copy that passed is never recorded as known',
    edits: [
      {
        file: '../src/stepCheck.ts',
        find: '  if (shown && made.has(value)) known.add(value)',
        replace: '',
      },
    ],
    tests,
  },
]
