const commutes = '../src/transitionCommutes.ts'
const tests = ['packages/metakit/test/combine.test.ts']

const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit(
    'same-operation claims any operation commutes',
    '../src/transitionWrites.ts',
    "        Node.foreignName(opA) === Node.foreignName(opB) &&\n        claimed(opA, ['commutative', 'associative'], options) &&\n        claimed(opB, ['commutative', 'associative'], options)",
    '        true',
  ),
  edit(
    'same-operation ignores foreignName equality',
    '../src/transitionWrites.ts',
    '        Node.foreignName(opA) === Node.foreignName(opB) &&\n',
    '',
  ),
  edit(
    'a combine accepts unlessRefused associativity',
    '../src/transitionWrites.ts',
    '  op.claims.associative === true &&\n  claims.every',
    '  op.claims.associative !== undefined &&\n  claims.every',
  ),
  edit(
    'a combine reads its claims with no policy (K29)',
    '../src/transitionWrites.ts',
    '  claims.every(claim => RewritePolicy.applies(options?.rewritePolicy, op, claim, options?.foreign))',
    '  claims.every(claim => op.claims[claim] !== undefined)',
  ),
  edit(
    'idempotent-operation ignores associative requirement',
    commutes,
    "!claimed(write.way.op, ['idempotent', 'associative'], options)",
    "!claimed(write.way.op, ['idempotent'], options)",
  ),
  edit(
    'pairs read commutes with no policy',
    '../src/pairs.ts',
    '    const verdict = commutes(a, b, options)',
    '    const verdict = commutes(a, b)',
  ),
]
