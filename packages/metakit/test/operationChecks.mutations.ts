const checks = '../src/operationChecks.ts'
const equations = '../src/ops/lawEquations.ts'
const tests = ['packages/metakit/test/operationChecks.test.ts']

const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit(
    'checkOperation treats pairwise refusals as law evidence',
    equations,
    '!Node.isRefusal(left) && !Node.isRefusal(right)',
    'true',
  ),
  edit(
    'checkOperation treats strict null propagation as law evidence',
    equations,
    "(op.nulls === 'own' || !args.includes(null)) &&",
    '',
  ),
  edit(
    'checkOperation skips identity',
    equations,
    'if (identity !== undefined) binaryUnit',
    'if (false && identity !== undefined) binaryUnit',
  ),
  edit(
    'checkOperation skips absorbing values',
    equations,
    'if (absorbing !== undefined) binaryUnit',
    'if (false && absorbing !== undefined) binaryUnit',
  ),
  edit(
    'checkOperation compares one grouping with itself for associativity',
    equations,
    'const rhs = run([a, run([b, c])])',
    'const rhs = lhs',
  ),
  edit(
    'checkOperation ignores the monotone direction',
    equations,
    "const ok = dir === 'up' ? Number(rLo) <= Number(rHi) : Number(rLo) >= Number(rHi)",
    'const ok = true',
  ),
  edit(
    'checkOperation skips idempotent check',
    equations,
    'if (idempotent === true) {',
    'if (false && idempotent === true) {',
  ),
  edit(
    'checkOperation skips commutative check',
    equations,
    'if (commutative === true) {',
    'if (false && commutative === true) {',
  ),
  edit(
    'checkOperation skips invertible check',
    equations,
    'if (invertible !== undefined) {',
    'if (false && invertible !== undefined) {',
  ),
  edit(
    'checkOperation skips SQL parity mismatch detection',
    checks,
    'if (!sameAnswer(sqlAnswers[i], recordedAnswers[i])) {',
    'if (false && !sameAnswer(sqlAnswers[i], recordedAnswers[i])) {',
  ),
]
