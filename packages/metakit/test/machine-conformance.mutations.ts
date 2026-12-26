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
        find: '      const branches = agreeCases(value, [',
        replace:
          '      const branches = !acceptsNull && !this.hasValue(branch.cond) ? this.unvalued(branch.cond) : agreeCases(value, [',
      },
    ],
    tests,
  },
  {
    name: 'an arm is proved past a case Tier 3 refutes (#692)',
    edits: [
      {
        file: '../src/prove/transition.ts',
        find: '      ...refused.map(neverTaken),\n',
        replace: '',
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
        find: '    after: Option.getOrUndefined(after),\n',
        replace: '    after: before,\n',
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
  {
    name: 'boundary: the sweep skips the twin Schemas, which the zero count names',
    edits: [
      {
        file: 'support/proverBoundaryCases.ts',
        find: '    awkwardInRecord,\n    twinSchemas,\n',
        replace: '    awkwardInRecord,\n',
      },
    ],
    tests,
  },
]
