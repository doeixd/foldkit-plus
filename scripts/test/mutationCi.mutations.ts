const script = '../mutation-ci.mjs'
const tests = ['scripts/test/mutationCi.test.ts']

export default [
  {
    name: 'the planner reads the hook repository instead of the requested range',
    edits: [
      {
        file: script,
        find: 'from === root ? process.env : withoutGit(process.env)',
        replace: 'process.env',
      },
    ],
    tests,
  },
  {
    name: 'a measured test is scheduled at the default cost',
    edits: [
      { file: script, find: 'if (measured.has(test)) return measured.get(test)', replace: '' },
    ],
    tests,
  },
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
        find: 'return { shards: packed, left }',
        replace: 'return { shards: packed.slice(1), left }',
      },
    ],
    tests,
  },
  {
    name: 'a split spec spends spare capacity on a tail that will be repeated',
    edits: [
      {
        file: script,
        find: 'else left.push(...jobs)',
        replace:
          'else for (const job of jobs) { if (heaviest(pack([...taken, job], shards)) <= budget) taken.push(job); else left.push(job) }',
      },
    ],
    tests,
  },
  {
    name: 'a costly backlog job runs before a requested spec',
    edits: [
      {
        file: script,
        find: 'rank.get(a.spec) - rank.get(b.spec)',
        replace: '0',
      },
    ],
    tests,
  },
  {
    name: 'a spec owed by an earlier run is forgotten',
    edits: [{ file: script, find: 'owed.includes(spec.path)', replace: 'false' }],
    tests,
  },
  {
    name: 'a spec is owed no longer once one job of it passed',
    edits: [
      {
        file: script,
        find: 'passed.filter(each => each === spec).length < count',
        replace: '!passed.includes(spec)',
      },
    ],
    tests,
  },
  {
    name: 'a newer push cancels a run',
    edits: [
      {
        file: '../../.github/workflows/mutations.yml',
        find: 'cancel-in-progress: false',
        replace: 'cancel-in-progress: true',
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
