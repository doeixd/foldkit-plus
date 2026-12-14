/**
 * Mutations for writing under a null or absent parent in `Transition.run` (#652).
 * `pnpm mutate packages/metakit/test/write-under-null.mutations.ts`.
 */
const tests = ['packages/metakit/test/write-under-null.test.ts']

export default [
  {
    name: 'null/absent parent check removed',
    edits: [
      {
        file: '../src/writeStepChecks.ts',
        find: '  return missing === -1\n',
        replace: '  return true\n',
      },
    ],
    tests,
  },
  {
    name: 'checks only the immediate parent instead of every proper prefix',
    edits: [
      {
        file: '../src/writeStepChecks.ts',
        find: `  const missing = indexWhere(sliced(target, 0, target.length - 1), (_, index) => {
    const held = readAt(sliced(target, 0, index + 1), state)
    return Option.isNone(held) || held.value === null || held.value === undefined
  })`,
        replace: `  const missing =
    target.length > 1
      ? (() => {
          const held = readAt(sliced(target, 0, target.length - 1), state)
          return Option.isNone(held) || held.value === null || held.value === undefined
            ? target.length - 2
            : -1
        })()
      : -1`,
      },
    ],
    tests,
  },
  {
    name: 'skips null parents while keeping absent-key refusal',
    edits: [
      {
        file: '../src/writeStepChecks.ts',
        find: 'return Option.isNone(held) || held.value === null || held.value === undefined',
        replace: 'return Option.isNone(held) || held.value === undefined',
      },
    ],
    tests,
  },
  {
    name: 'skips absent keys while keeping null-parent refusal',
    edits: [
      {
        file: '../src/writeStepChecks.ts',
        find: 'return Option.isNone(held) || held.value === null || held.value === undefined',
        replace: 'return Option.isSome(held) && (held.value === null || held.value === undefined)',
      },
    ],
    tests,
  },
  {
    name: 'skips undefined parents while keeping null and absent refusal',
    edits: [
      {
        file: '../src/writeStepChecks.ts',
        find: 'return Option.isNone(held) || held.value === null || held.value === undefined',
        replace: 'return Option.isNone(held) || held.value === null',
      },
    ],
    tests,
  },
]
