/** `pnpm mutate packages/metakit/test/prove-fn-option-witness.mutations.ts` */
const tests = ['packages/metakit/test/prove-fn-option-witness.test.ts']

export default [
  {
    name: 'a function witness gives the logical value of an Option instead of the parameter',
    edits: [
      {
        file: '../src/prove/witness.ts',
        find: 'put(flat, name, read(info.segments))',
        replace:
          'put(flat, name, ((v: unknown) => (Option.isOption(v) ? Option.getOrNull(v) : v))(read(info.segments)))',
      },
    ],
    tests,
  },
  {
    name: 'the prover declines to replay an Option parameter whose encoding differs',
    edits: [
      {
        file: '../src/prove/fn.ts',
        find: 'else if (holdsAnOption(paramsVal))',
        replace: 'else if (false)',
      },
    ],
    tests,
  },
]
