const tests = ['packages/metakit/test/tla-conformance.test.ts']
const file = '../src/prove/evidence.ts'

export default [
  {
    name: 'Bridge A: an earlier solver version serves a cached proof',
    edits: [
      {
        file,
        find: '      profile: `${backend.name}/${backend.encoding}@${version}`,',
        replace: '      profile: `${backend.name}/${backend.encoding}`,',
      },
    ],
    tests,
  },
  {
    name: 'Bridge A: a cache hit reads the entry but runs the solver again',
    edits: [
      {
        file,
        find: '    if (Option.isSome(kept)) {',
        replace: '    if (Option.isSome(kept)) {\n      yield* prove',
      },
    ],
    tests,
  },
]
