/**
 * The machine's Schema owns every arm's step (#873), broken in turn:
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
]
