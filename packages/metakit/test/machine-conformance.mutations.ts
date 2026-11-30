/**
 * Holes in `Prove.machine`'s report the generated machines must find:
 * `pnpm mutate packages/metakit/test/machine-conformance.mutations.ts`
 */
const tests = ['packages/metakit/test/machine-conformance.test.ts']
const machine = '../src/prove/machine.ts'

export default [
  {
    name: 'an If whose condition may have no value records no gap of its branches, so the solver proves past a finite field',
    edits: [
      {
        file: '../src/abstract/fits.ts',
        find: '      const branches = agree([',
        replace:
          '      const branches = !acceptsNull && !this.hasValue(branch.cond) ? this.unvalued(branch.cond) : agree([',
      },
    ],
    tests,
  },
  {
    name: 'an undecided arm is reported proved',
    edits: [
      {
        file: machine,
        find: "        Unknown: () => 'undecided',",
        replace: "        Unknown: () => 'proved',",
      },
    ],
    tests,
  },
  {
    name: "a refuted arm's witness names the state before as the state after",
    edits: [
      {
        file: '../src/prove/witness.ts',
        find: '    input,\n    after,\n',
        replace: '    input,\n    after: before,\n',
      },
    ],
    tests,
  },
  {
    name: 'startChecked is set whatever the machine',
    edits: [
      {
        file: machine,
        find: '      startChecked: Option.isSome(m.start),',
        replace: '      startChecked: true,',
      },
    ],
    tests,
  },
]
