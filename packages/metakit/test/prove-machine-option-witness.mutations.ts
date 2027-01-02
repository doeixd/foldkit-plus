const tests = ['packages/metakit/test/prove-machine-option-witness.test.ts']

export default [
  {
    name: 'an arm names the read value instead of the Option the state holds',
    edits: [
      {
        file: '../src/prove/witness.ts',
        find: 'put(flat, name, read(info.segments))',
        replace:
          'put(flat, name, ((v: unknown) => Option.isOption(v) ? Option.getOrNull(v) : v)(read(info.segments)))',
      },
    ],
    tests,
  },
  {
    name: 'a refuted arm reports the original state as its invalid candidate',
    edits: [
      {
        file: '../src/prove/witness.ts',
        find: 'after: Option.getOrUndefined(after),',
        replace: 'after: before,',
      },
    ],
    tests,
  },
]
