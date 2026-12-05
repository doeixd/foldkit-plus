const tests = ['packages/metakit/test/attestClaims.test.ts']
const file = '../src/ops/lawEquations.ts'

const equation = (name: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  {
    name: 'attestation stops checking sample arity at the first counterexample',
    edits: [
      {
        file,
        find: 'if (broken !== undefined) continue',
        replace: 'if (broken !== undefined) break',
      },
    ],
    tests,
  },
  {
    name: 'attestation issues evidence for a broken or unwitnessed claim',
    edits: [
      {
        file,
        find: '  const evidence =',
        replace: '  for (const result of results) held.push(result.claim)\n  const evidence =',
      },
    ],
    tests,
  },
  {
    name: 'evidence forgets the operations it could call but did not have bound',
    edits: [
      {
        file: '../src/ops/lawsForeign.ts',
        find: 'for (const key of mayCall) dependencies.set(key, undefined)',
        replace: '',
      },
    ],
    tests,
  },
  equation(
    'left identity puts the unit on the right',
    'const args = [value, b]',
    'const args = [b, value]',
  ),
  equation(
    'right identity puts the unit on the left',
    'const args = [a, value]',
    'const args = [value, a]',
  ),
  equation(
    'absorbing expects the operand back',
    "binaryUnit('absorbing', absorbing, () => absorbing.result)",
    "binaryUnit('absorbing', absorbing, operand => operand)",
  ),
  equation(
    'unary idempotence compares the second application with the input',
    "return compare('idempotent', [once], run([once]), once, [x])",
    "return compare('idempotent', [once], run([once]), x, [x])",
  ),
  equation(
    'binary idempotence expects the argument count',
    "return compare('idempotent', args, run(args), x)",
    "return compare('idempotent', args, run(args), args.length)",
  ),
  equation(
    'commutativity compares one order with itself',
    'run(args), run([b, a])',
    'run(args), run([a, b])',
  ),
  equation(
    'associativity swaps the operands of the left grouping',
    'const lhs = run([run(ab), c])',
    'const lhs = run([c, run(ab)])',
  ),
  equation(
    'associativity swaps the operands of the right grouping',
    'const rhs = run([a, run([b, c])])',
    'const rhs = run([run([b, c]), a])',
  ),
  equation(
    'the inverse runs on the wrong operand',
    'const inverseArgs = [forward, b]',
    'const inverseArgs = [forward, a]',
  ),
  equation(
    'monotonicity orders the pair backwards',
    'const [lo, hi] = value < other ? [base, args] : [args, base]',
    'const [lo, hi] = value < other ? [args, base] : [base, args]',
  ),
  equation('totality accepts a null answer', 'actual !== null ||', 'true ||'),
]
