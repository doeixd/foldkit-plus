/** `pnpm mutate packages/metakit/test/checker-witness.mutations.ts` */
const tests = ['packages/metakit/test/checker-false-replayed.test.ts']

export default [
  {
    name: "a checker's False drops the counterexample it replayed",
    edits: [
      {
        file: '../src/abstract/replay.ts',
        find: 'onSome: found => Verdict.False(Option.some(witnessOf(found))),',
        replace: 'onSome: () => Verdict.False(Option.none()),',
      },
    ],
    tests,
  },
  {
    name: 'a witness names a record whole, not through its fields',
    edits: [
      {
        file: '../src/abstract/replay.ts',
        find: '    for (const key of keys) walk([...at, key], held[key])',
        replace: '    named[Path.format(at)] = held',
      },
    ],
    tests,
  },
]
