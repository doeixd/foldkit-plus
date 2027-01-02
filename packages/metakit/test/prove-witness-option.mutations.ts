/**
 * Holes in a prover's witness over an `Option` field:
 * `pnpm mutate packages/metakit/test/prove-witness-option.mutations.ts`
 */
const tests = ['packages/metakit/test/prove-witness-option.test.ts']

const edit = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/prove/witness.ts', find, replace }],
  tests,
})

export default [
  edit(
    'the witness holds what evaluation reads, null or the bare value, not the Option',
    'put(flat, name, read(info.segments))',
    'put(flat, name, ((v: unknown) => (Option.isOption(v) ? Option.getOrNull(v) : v))(read(info.segments)))',
  ),
  edit(
    'a field inside an Option is named on its own too',
    'outer.length < segments.length && outer.every',
    'false && outer.every',
  ),
  edit(
    'a record that is none is left out of the witness',
    "if (own.as !== 'omit') named.push([name, info])",
    "if (own.as !== 'omit' && info.sort !== 'struct') named.push([name, info])",
  ),
  {
    name: 'a present record that names no field is left out of the witness (#914)',
    edits: [
      {
        file: '../src/prove/witness.ts',
        find: '    put(flat, name, record)\n',
        replace: '\n',
      },
    ],
    tests: [...tests, 'packages/metakit/test/small-agreement-read-forms-provers.test.ts'],
  },
  edit(
    'a present record inside a present record names neither (#914)',
    'shown.push([name, info])',
    'void 0',
  ),
  {
    name: 'a slice that holds nothing is named too (#914)',
    edits: [
      {
        file: '../src/prove/witness.ts',
        find: '    if (roots.has(name)) continue\n',
        replace: '\n',
      },
    ],
    tests: ['packages/metakit/test/prove-review.test.ts'],
  },
  {
    name: 'a present record its Schema requires is left out of the witness (#948)',
    edits: [
      {
        file: '../src/prove/witness.ts',
        find: 'if (roots.has(name)) continue',
        replace: 'if (!shape.absences.has(`absent:${name}`)) continue',
      },
    ],
    tests: [...tests, 'packages/metakit/test/prove-witness-entries.test.ts'],
  },
  edit(
    'a present record inside an Option is left out of the witness',
    "if (info.sort !== 'struct' || info.isOption) named.push([name, info])",
    "if (info.sort !== 'struct') named.push([name, info])",
  ),
]
