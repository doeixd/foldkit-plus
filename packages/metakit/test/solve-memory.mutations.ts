export default [
  {
    name: 'every solve opens a Z3 context and never frees it',
    edits: [
      {
        file: '../src/prove/solve.ts',
        find: "return new Context('metakit')",
        replace: 'return Context',
      },
      {
        file: '../src/prove/solve.ts',
        find: 'const z3 = yield* loadZ3',
        replace: "const z3 = new (yield* loadZ3)('metakit')",
      },
    ],
    tests: ['packages/metakit/test/solve-memory.test.ts'],
    survives:
      'the mutant does fail the test, by exhausting Z3: the WASM heap aborts at 2 GB ("Cannot enlarge memory arrays") and the aborted worker then hangs, so the runner reports it invalid after about 15 minutes instead of killed; it was run once by hand and the worker had to be stopped',
  },
]
