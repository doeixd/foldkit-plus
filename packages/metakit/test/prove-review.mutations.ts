/**
 * Each fix of a wrong `True` or a throw in the prover, reverted. The tests
 * written for it must find each, and so must the generated sweeps alone,
 * which hold the whole class:
 * `pnpm mutate packages/metakit/test/prove-review.mutations.ts`
 */
const fixed = [
  'packages/metakit/test/prove-review.test.ts',
  'packages/metakit/test/sql-lowering.test.ts',
]
const sweeps = [
  'packages/metakit/test/conformance.test.ts',
  'packages/metakit/test/policy-conformance.test.ts',
]

const reverts: ReadonlyArray<
  readonly [name: string, module: string, find: string, replace: string]
> = [
  [
    'a set write over a null list is null though its element refuses',
    'prove/lowerOpsSets',
    `        b!.refused,
        z3.And(z3.Not(a!.isNull), s.bad),
        z3.And(z3.Not(b!.isNull), e.bad),`,
    `        z3.And(z3.Not(a!.isNull), z3.Or(b!.refused, z3.And(z3.Not(b!.isNull), z3.Or(s.bad, e.bad)))),`,
  ],
  [
    'a null operand holds the NUL of a branch it did not take',
    'prove/lowerNode',
    'z3.Or(...args.map((arg, index) => z3.And(z3.Not(operands[index]!.isNull), nulOf(arg)))),',
    'z3.Or(...args.map(nulOf)),',
  ],
  [
    'a set write answers a null list before refusing NUL text',
    'prove/lowerNode',
    '        const nul = z3.And(\n          z3.Not(anyRefused(operands)),\n          z3.Or(...args.map((arg, index) => z3.And(z3.Not(operands[index]!.isNull), nulOf(arg)))),\n        )',
    "        const nul = z3.And(\n          z3.Not(anyRefused(operands)),\n          op.id === 'arr.include' || op.id === 'arr.exclude' ? z3.Not(anyNull(operands)) : z3.Bool.val(true),\n          z3.Or(...args.map((arg, index) => z3.And(z3.Not(operands[index]!.isNull), nulOf(arg)))),\n        )",
  ],
  [
    'two paths whose segments join to one text are one name',
    'path',
    "        .map(segment => (segment === '$' ? '\\\\$' : segment.replace(/[\\\\.]/g, '\\\\$&')))\n",
    '',
  ],
  [
    'a literal Schema admits only a safe integer',
    'prove/lowerContext',
    'if (info.literals.length === 0) guard(z3.Not(unsafe(made)))',
    'guard(z3.Not(unsafe(made)))',
  ],
  [
    'an integer past the safe range goes to z3 as a number',
    'prove/lowerContext',
    'const val = (value: number): ZArith => z3.Int.val(BigInt(value))',
    'const val = (value: number): ZArith => z3.Int.val(value)',
  ],
]

const holders = [
  { suffix: '', tests: fixed },
  { suffix: ' (the sweeps)', tests: sweeps },
]

export default [
  ...reverts.flatMap(([name, module, find, replace]) =>
    holders.map(({ suffix, tests }) => ({
      name: name + suffix,
      edits: [{ file: '../src/' + module + '.ts', find, replace }],
      tests,
    })),
  ),
  // A completeness fix, not a wrong True: the soundness sweeps do not hold it, and the
  // ceilings on what the prover declines (plan row 80) do.
  ...(
    [
      ['', 'packages/metakit/test/prove-review.test.ts'],
      [' (the ceilings)', 'packages/metakit/test/transition-conformance.test.ts'],
    ] as const
  ).map(([suffix, holder]) => ({
    name: 'the solver keeps a counterexample whose goal is refused though one is false' + suffix,
    edits: [
      {
        file: '../src/prove/solve.ts',
        find: "return decided === 'sat' ? read() : any",
        replace: 'return any',
      },
    ],
    tests: [holder],
  })),
]
