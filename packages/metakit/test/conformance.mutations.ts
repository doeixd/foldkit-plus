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
  edit(
    'SQLite compares samples even when the database loses noncharacters',
    'conformanceLowerings',
    "probe.success !== 'UTF-8'",
    'false',
    'conformance',
  ),
  residual(
    'residualize soundness checks only the first environment',
    'for (const env of envs) {',
    'for (const env of envs.slice(0, 1)) {',
  ),
  residual(
    'residualize soundness ignores a different concrete answer',
    'if (!sameOutcome(full, residual)) return',
    'if (false && !sameOutcome(full, residual)) return',
  ),
  operation(
    'commutativity checks boundary pairs but skips seeded pairs',
    'for (let i = 0; i < 1000; i++) yield [pick(firstPool), pick(poolB)]',
    '',
  ),
  equation(
    'a matching equation without a value witness discharges the claim',
    'if (checked.success.length > 0) runs += 1',
    'if (checked.success.length > 0) runs += 1\n        else count.compared(0)',
  ),
  equation(
    'right identity checks the left identity equation',
    '[[a, value], a]',
    '[[value, a], a]',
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
    'if (unlessRefused && (Node.isRefusal(lhs) || Node.isRefusal(rhs))) return nothing',
    'if (unlessRefused && (Node.isRefusal(lhs) || Node.isRefusal(rhs))) return whole',
  ),
  equation(
    'conditional associativity demands agreement even when a grouping refuses',
    'if (unlessRefused && (Node.isRefusal(lhs) || Node.isRefusal(rhs))) return nothing',
    '',
  ),
  equation(
    'strict null propagation witnesses an equation when both sides return null',
    "(op.nulls === 'own' || !args.includes(null)) &&",
    "(op.nulls === 'own' || (left === null && right === null) || !args.includes(null)) &&",
  ),
  operation(
    'SQL parity passes when no valid calls were available',
    'const parity = claimOf([runner.dialect])',
    'const parity = claimOf([runner.dialect])\n    parity.compared(0)',
  ),
]
