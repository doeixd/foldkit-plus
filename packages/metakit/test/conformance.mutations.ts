const edit = (name: string, module: string, find: string, replace: string, test: string) => ({
  name,
  edits: [{ file: '../src/' + module + '.ts', find, replace }],
  tests: ['packages/metakit/test/' + test + '.test.ts'],
})

const operation = (name: string, find: string, replace: string) =>
  edit(name, 'operationChecks', find, replace, 'operationChecks')

const equation = (name: string, find: string, replace: string) =>
  edit(name, 'ops/lawEquations', find, replace, 'operationChecks')

const residual = (name: string, find: string, replace: string) =>
  edit(name, 'conformance', find, replace, 'conformance')

export default [
  residual(
    'residualize soundness checks only the first environment',
    'for (const env of envs) {',
    'for (const env of envs.slice(0, 1)) {',
  ),
  residual(
    'residualize soundness ignores a different concrete answer',
    'if (!sameOutcome(full, residual)) {',
    'if (false && !sameOutcome(full, residual)) {',
  ),
  operation(
    'commutativity checks boundary pairs but skips seeded pairs',
    'for (let i = 0; i < 1000; i++) yield [pick(firstPool), pick(poolB)]',
    '',
  ),
  equation(
    'a matching equation without a value witness discharges the claim',
    'else if (witnessed) {',
    'else if (true) {',
  ),
  equation(
    'right identity checks the left identity equation',
    'const args = [a, value]',
    'const args = [value, a]',
  ),
  equation(
    'commutativity compares the original argument order twice',
    'run(args), run([b, a])',
    'run(args), run([a, b])',
  ),
  equation(
    'associativity swaps the operands of the right grouping',
    'const rhs = run([a, run([b, c])])',
    'const rhs = run([run([b, c]), a])',
  ),
  equation(
    'conditional associativity counts a skipped refusal as evidence',
    'if (unlessRefused && (Node.isRefusal(lhs) || Node.isRefusal(rhs))) return false',
    'if (unlessRefused && (Node.isRefusal(lhs) || Node.isRefusal(rhs))) return true',
  ),
  equation(
    'conditional associativity demands agreement even when a grouping refuses',
    'if (unlessRefused && (Node.isRefusal(lhs) || Node.isRefusal(rhs))) return false',
    '',
  ),
  equation(
    'strict null propagation witnesses an equation when both sides return null',
    "(op.nulls === 'own' || !args.includes(null)) &&",
    "(op.nulls === 'own' || (left === null && right === null) || !args.includes(null)) &&",
  ),
  operation(
    'SQL parity passes when no valid calls were available',
    'if (recordedCalls.length === 0) {',
    'if (false && recordedCalls.length === 0) {',
  ),
]
