const checks = '../src/operationChecks.ts'
const define = '../src/operationDefine.ts'
const obligations = '../src/operationChecksObligations.ts'
const schema = '../src/operationSchema.ts'
const samples = '../src/operationChecksSamples.ts'
const tests = ['packages/metakit/test/operation-retraction.test.ts']

const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit(
    'a retraction takes raw hand samples',
    samples,
    'const hand = reads(admitted)',
    'const hand = admitted',
  ),
  edit(
    'a retraction takes raw seeded samples',
    samples,
    'reads(sampled.values.filter(val => (admitNull && val === null) || is(val)))',
    'sampled.values.filter(val => (admitNull && val === null) || is(val))',
  ),
  edit(
    'a retraction claim is not stored',
    define,
    ': { retraction: Object.freeze({ of: claimed(retraction.of) }) }),',
    ': {}),',
  ),
  edit(
    'a retraction on an operation of two arguments is taken',
    define,
    'if (undone !== undefined && (args.length !== 1 || undone.args?.length !== 1)) {',
    'if (false) {',
  ),
  edit(
    'checkOperation does not check a retraction',
    checks,
    'if (claims.retraction !== undefined) {',
    'if (false) {',
  ),
  edit(
    'a result that is not the sample passes',
    checks,
    'if (!sameAnswer(back, x)) {',
    'if (false) {',
  ),
  edit(
    'a refusal by the operation undone passes',
    checks,
    'if (Node.isRefusal(there)) {',
    'if (false) {',
  ),
  edit('a refusal by the retraction passes', checks, 'if (Node.isRefusal(back)) {', 'if (false) {'),
  edit(
    'the retraction is applied to the sample, not to what the other gave',
    checks,
    'const back = run(op, [there], false)',
    'const back = run(op, [x], false)',
  ),
  edit(
    'a held retraction is not discharged',
    checks,
    "onSuccess: runs => recordClaim('retraction', Temporal.WalkResult.Held({ seed, runs })),",
    'onSuccess: () => {},',
  ),
  edit(
    'a retraction is owed by no obligation',
    obligations,
    "if (claims.retraction !== undefined) names.push('retraction')",
    '',
  ),
  edit(
    'a list of operations does not owe the laws of the operation a retraction undoes',
    obligations,
    'if (op.claims.retraction !== undefined) addOp(op.claims.retraction.of)',
    '',
  ),
  edit(
    'an expression does not owe the laws of the operation a retraction undoes',
    '../src/operationChecksDependencies.ts',
    'if (op.claims.retraction !== undefined) visitOp(op.claims.retraction.of)',
    '',
  ),
  edit(
    'describe leaves a retraction out',
    schema,
    '? { retraction: { of: Node.foreignName(claims.retraction.of) } }',
    '? {}',
  ),
  edit(
    "a derived operation's contract hash leaves a retraction out",
    '../src/definitionHash.ts',
    'claims.retraction === undefined ? undefined : { of: Node.foreignName(claims.retraction.of) },',
    'undefined,',
  ),
  edit(
    'a record sample cannot be written',
    samples,
    "if (typeof value === 'object' && value !== null) {",
    'if (false) {',
  ),
]
