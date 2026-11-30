/**
 * Each fix of a wrong `True` or a throw in the prover, reverted; the tests
 * beside it must find each:
 * `pnpm mutate packages/metakit/test/prove-review.mutations.ts`
 */
const tests = [
  'packages/metakit/test/prove-review.test.ts',
  'packages/metakit/test/sql-lowering.test.ts',
]

const edit = (name: string, module: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/' + module + '.ts', find, replace }],
  tests,
})

export default [
  edit(
    'a set write over a null list is null though its element refuses',
    'prove/lowerOpsSets',
    `        b!.refused,
        z3.And(z3.Not(a!.isNull), z3.Not(b!.isNull), z3.Or(s.bad, e.bad)),`,
    `        z3.And(z3.Not(a!.isNull), z3.Or(b!.refused, z3.And(z3.Not(b!.isNull), z3.Or(s.bad, e.bad)))),`,
  ),
  edit(
    'a null operand holds the NUL of a branch it did not take',
    'prove/lowerNode',
    'z3.Or(...args.map((arg, index) => z3.And(z3.Not(operands[index]!.isNull), nulOf(arg)))),',
    'z3.Or(...args.map(nulOf)),',
  ),
  edit(
    'a set write refuses a NUL before it answers a null list',
    'prove/lowerNode',
    "const nullFirst = op.id === 'arr.include' || op.id === 'arr.exclude'",
    'const nullFirst = false',
  ),
  edit(
    'two paths whose segments join to one text are one name',
    'path',
    "        .map(segment => (segment === '$' ? '\\\\$' : segment.replace(/[\\\\.]/g, '\\\\$&')))\n",
    '',
  ),
  edit(
    'a literal Schema admits only a safe integer',
    'prove/lowerContext',
    'if (whole && info.literals.length === 0) guard(z3.Not(unsafe(made)))',
    'if (whole) guard(z3.Not(unsafe(made)))',
  ),
  edit(
    'an integer past the safe range goes to z3 as a number',
    'prove/lowerContext',
    '            ? z3.Int.val(BigInt(value))',
    '            ? z3.Int.val(value)',
  ),
]
