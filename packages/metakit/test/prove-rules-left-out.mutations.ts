/** Mutations of what the solver does with a rule it cannot read, or reads over a number that may be NaN (`prove/solve.ts`, `prove/refute.ts`). */
const change = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/prove/${file}.ts`, find, replace }],
  tests: ['packages/metakit/test/prove-rules-left-out.test.ts'],
})

export default [
  change(
    'a rule the solver cannot read costs the answer',
    'solve',
    'if (!(error instanceof LowerUnsupportedError)) throw error\n      without',
    'throw error\n      without',
  ),
  change(
    'a counterexample is not asked whether it keeps every rule',
    'refute',
    'given.every(rule => holdsOf(rule, env)) &&',
    '',
  ),
  change(
    'a declined counterexample does not say which rule was not read',
    'refute',
    'without === undefined',
    'true',
  ),
  change(
    'what a rule over a number that may be NaN rules out is a proof',
    'solve',
    "if ((await check()) !== 'unsat') return orderless(Option.getOrThrow(mayBeNaN))",
    'await check()',
  ),
  change(
    'a rule over a number that may be NaN costs the proof',
    'solve',
    "if (status === 'unsat' && nanReads.size === 0 && overNaN.length > 0) {",
    "if (status === 'unsat' && overNaN.length > 0) return orderless(Option.getOrThrow(mayBeNaN))\n  if (false) {",
  ),
  change(
    'an opaque term a rule alone reads costs the counterexample',
    'solve',
    'if (opaque.size > opaqueInRules)',
    'if (opaque.size > 0)',
  ),
  {
    name: 'a call the solver does not read counts as one it was held to',
    edits: [
      {
        file: '../src/conformanceLowerings.ts',
        find: 'Verdict.isUnknown(verdict) || unread === true',
        replace: 'Verdict.isUnknown(verdict)',
      },
    ],
    tests: ['packages/metakit/test/conformance.test.ts'],
  },
]
