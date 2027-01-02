/**
 * A loadable definition through JSON text, broken in turn:
 * `pnpm mutate packages/metakit/test/loadable-text.mutations.ts`.
 */
const tests = ['packages/metakit/test/loadable-text.test.ts']
const one = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})

export default [
  one(
    'an undefined is written as the null JSON makes of it',
    'writtenCheck.ts',
    "if (value === undefined) return { _t: 'undefined' }",
    'if (value === undefined) return null',
  ),
  one(
    'a bigint is written as a number',
    'writtenCheck.ts',
    "if (typeof value === 'bigint') return { _t: 'bigint', v: value.toString() }",
    "if (typeof value === 'bigint') return Number(value)",
  ),
  one(
    '-0 is written as it is, and read as 0',
    'writtenCheck.ts',
    'Number.isFinite(value) && !Object.is(value, -0)',
    'Number.isFinite(value)',
  ),
  one(
    'NaN and the infinities are written as they are',
    'writtenCheck.ts',
    'Number.isFinite(value) && !Object.is(value, -0)',
    '!Object.is(value, -0)',
  ),
  one(
    'a bound of a rule is written as it is',
    'writtenCheck.ts',
    'bound: writeNumber(rule.bound)',
    'bound: rule.bound',
  ),
  one(
    'a raw undefined is read as undefined',
    'listedChecks.ts',
    "if (written === null || typeof written === 'string'",
    "if (written === undefined || written === null || typeof written === 'string'",
  ),
  one(
    'a raw -0 is taken',
    'listedChecks.ts',
    ' && !Object.is(written, -0)) return written',
    ') return written',
  ),
  one(
    'a bound of a rule is taken as it was written',
    'listedChecks.ts',
    "bound: readNumber(copy.bound, [...place, 'bound'])",
    'bound: copy.bound as number',
  ),
  one(
    'a text that is no bigint is handed to BigInt',
    'listedChecks.ts',
    ' && /^-?\\d+$/.test(v)) return BigInt(v)',
    ') return BigInt(v)',
  ),
  one(
    'a received definition holds its input check unwritten',
    'bundleLoadable.ts',
    'input: [writeCheck(checkOf(options.env.input))]',
    'input: [checkOf(options.env.input) as never]',
  ),
]
