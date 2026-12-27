const script = '../mutation-ci.mjs'
const tests = ['scripts/test/mutationCi.test.ts']

export default [
  {
    name: 'a spec whose edited file changed is not reached',
    edits: [
      {
        file: script,
        find: 'spec.mutations.some(({ edits }) => edits.some(file => touched.has(file)))',
        replace: 'false',
      },
    ],
    tests,
  },
  {
    name: 'a shard is dropped',
    edits: [
      {
        file: script,
        find: 'return { shards: pack(taken, count), left }',
        replace: 'return { shards: pack(taken, count).slice(1), left }',
      },
    ],
    tests,
  },
  {
    name: 'a cancelled shard counts as ended',
    edits: [
      {
        file: script,
        find: "step?.conclusion === 'success' || step?.conclusion === 'failure'",
        replace: 'step !== undefined',
      },
    ],
    tests,
  },
]
