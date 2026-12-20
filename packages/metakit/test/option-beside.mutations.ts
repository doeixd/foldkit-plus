/**
 * `pnpm mutate packages/metakit/test/option-beside.mutations.ts`: each
 * restores #916 in one place: a union holding an `Option` beside other
 * members stores a written value by the place's previous form, or as it is.
 */
const tests = ['packages/metakit/test/option-beside.test.ts']

export default [
  {
    name: 'the decision stores a value inside the Option only where the place holds one',
    edits: [
      {
        file: '../src/absenceWrite.ts',
        find: '): boolean => beside.inside(kept) && (holdsOption || !beside.bare(value))',
        replace: '): boolean => beside.inside(kept) && holdsOption',
      },
    ],
    tests,
  },
  {
    name: 'the decision prefers the bare member where both admit the value',
    edits: [
      {
        file: '../src/absenceWrite.ts',
        find: '): boolean => beside.inside(kept) && (holdsOption || !beside.bare(value))',
        replace: '): boolean => beside.inside(kept) && !beside.bare(value)',
      },
    ],
    tests,
  },
  {
    name: 'the step holds a write in the Option the place held before, whatever its plan says',
    edits: [
      {
        file: '../src/writeHoldRun.ts',
        find: '  if (!Option.isOption(held) || plan?.holdsOption === true)',
        replace: '  if (!Option.isOption(held))',
      },
    ],
    tests,
  },
  {
    name: 'the writer`s plan stores a value beside an Option as it is',
    edits: [
      {
        file: '../src/writeHolds.ts',
        find: '    if (beside === undefined || value === null || value === undefined) return value',
        replace: '    return value',
      },
    ],
    tests,
  },
  {
    name: 'holdOptionAst stores a value beside an Option as it is',
    edits: [
      {
        file: '../src/absenceShape.ts',
        find: '  if (value !== undefined && !Option.isOption(value) && Option.isSome(beside)) {',
        replace: '  if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'the writer`s plan carries no tests for a union beside an Option',
    edits: [
      {
        file: '../src/writeHoldsOf.ts',
        find: '          beside,\n',
        replace: '          beside: undefined,\n',
      },
    ],
    tests,
  },
]
