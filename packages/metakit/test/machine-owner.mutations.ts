/**
 * The machine's Schema owns every arm's step (#873), and a `Machine.each`
 * child's Schema the row it steps (#876), broken in turn:
 * `pnpm mutate packages/metakit/test/machine-owner.mutations.ts`.
 */
const tests = ['packages/metakit/test/machine-owner.test.ts']

export default [
  {
    name: '#873: an arm with its own Schema is checked against that Schema alone (the old binding)',
    edits: [
      {
        file: '../src/machineTypes.ts',
        find: '      keeps(own) || arm.carried.some(',
        replace: '      true || arm.carried.some(',
      },
    ],
    tests,
  },
  {
    name: "#873: the machine's Schema replaces the arm's own instead of joining it",
    edits: [
      {
        file: '../src/machineTypes.ts',
        find: '            stateSchema: arm.stateSchema,\n            carried: [{ schema: stateSchema, at: [] }, ...arm.carried],',
        replace:
          '            stateSchema: Option.some(stateSchema),\n            carried: arm.carried,',
      },
    ],
    tests,
  },
  {
    name: '#876: Machine.each keeps no child Schema at the row it steps (the old binding)',
    edits: [
      {
        file: '../src/machineEach.ts',
        find: '  const fold =\n    rowWritten === undefined\n',
        replace: '  const fold =\n    true\n',
      },
    ],
    tests,
  },
  {
    name: "#876: the child's Schema is taken as kept wherever the parent's list has a row Schema",
    edits: [
      {
        file: '../src/machineEach.ts',
        find: '  const rowWritten = Option.getOrUndefined(transition.keeps.written)',
        replace:
          '  const rowWritten = Option.isSome(list.ast) ? undefined : Option.getOrUndefined(transition.keeps.written)',
      },
    ],
    tests,
  },
  {
    name: '#876: the row check reads every row of a held list, not the one its key pins',
    edits: [
      {
        file: '../src/machineEachFold.ts',
        find: '      if (Option.isSome(after)) return [[after.value, Option.getOrUndefined(before)]]',
        replace:
          '      if (Option.isSome(after)) return next.toArray().map(row => [row, undefined] as const)',
      },
    ],
    tests,
  },
  {
    name: '#876: a refused row is named at its key alone, not under its list',
    edits: [
      {
        file: '../src/machineEachFold.ts',
        find: '[...list.place, key], list.target',
        replace: '[key], list.target',
        all: true,
      },
    ],
    tests,
  },
  {
    name: '#876: Compile.machine lowers an each patch with no row check',
    edits: [
      {
        file: '../src/compileRows.ts',
        find: '...(eachRow === undefined ? [] : [',
        replace: '...(true ? [] : [',
      },
    ],
    tests,
  },
  {
    name: "#876: a lowered row check names the row without its list's place",
    edits: [
      {
        file: '../src/loweredWritten.ts',
        find: 'concat(storedPlace(base, list), [',
        replace: 'concat([], [',
      },
    ],
    tests,
  },
]
