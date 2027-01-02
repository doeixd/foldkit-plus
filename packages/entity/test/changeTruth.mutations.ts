/**
 * What refuses a rule over one row refuses it over a change:
 * `pnpm mutate packages/entity/test/changeTruth.mutations.ts`.
 */
const tests = ['packages/entity/test/changeTruth.test.ts']
const run = '../src/judgeRun.ts'
const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  {
    name: 'a memory writer writes a row its rule cannot be asked of',
    edits: [
      {
        file: run,
        find: '!over.judging &&\n      !Option.exists(',
        replace: 'false &&\n      !Option.exists(',
      },
      { file: '../src/invariant.ts', find: 'if (open) {', replace: 'if (missing.size > 0) {' },
    ],
    tests: ['packages/remote-server/test/memoryWriter.test.ts'],
  },
  edit(
    'a value no rule can be asked of is taken for another row',
    run,
    '!over.judging &&\n      !Option.exists(',
    'false &&\n      !Option.exists(',
  ),
  edit(
    'one missing row excuses every other value',
    run,
    'each.every(Option.isSome)',
    'each.some(Option.isSome)',
  ),
  edit(
    'a rule left open is valid',
    '../src/invariant.ts',
    'if (open) {',
    'if (missing.size > 0) {',
  ),
]
