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
    'if (!inside(info.segments)) flat[name] = read(info.segments)',
    'if (!inside(info.segments)) flat[name] = ((v: unknown) => (Option.isOption(v) ? Option.getOrNull(v) : v))(read(info.segments))',
  ),
  edit(
    'a field inside an Option is named on its own too',
    'outer.length < segments.length && outer.every',
    'false && outer.every',
  ),
  edit(
    'a record that is none is left out of the witness',
    "if (own.as !== 'omitted') named.push([name, info])",
    "if (own.as !== 'omitted' && info.sort !== 'struct') named.push([name, info])",
  ),
  edit(
    'a present record inside an Option is left out of the witness',
    "if (info.sort !== 'struct' || info.isOption) named.push([name, info])",
    "if (info.sort !== 'struct') named.push([name, info])",
  ),
]
