/** Each reader the conformance sweep holds to evaluation, broken where only the new checks see it. */
const conformance = ['packages/metakit/test/conformance.test.ts']

const edit = (name: string, module: string, find: string, replace: string) => ({
  name,
  edits: [{ file: '../src/' + module + '.ts', find, replace }],
  tests: conformance,
})

export default [
  edit(
    'Postgres measures text in bytes',
    'sqlOperators',
    "byDialect('char_length', 'length')",
    "byDialect('octet_length', 'length')",
  ),
  edit(
    'the solver reads a negation as its operand',
    'prove/lowerOpsCore',
    'const result = number(a!).neg()',
    'const result = number(a!)',
  ),
  edit(
    'a known null first operand decides null.coalesce',
    'ops/laws',
    'if (Option.isSome(first) && first.value !== null) return Option.some({ value: first.value })',
    'if (Option.isSome(first)) return Option.some({ value: first.value })',
  ),
  edit(
    'a known null decides a strict call beside an operand that may refuse',
    'ops/laws',
    'args.every((arg, index) => isNull(index) || view.cannotRefuse(arg))',
    'args.every(() => true)',
  ),
  {
    ...edit(
      'a time operation lowers over a day that may hold a fraction',
      'sqlOperators',
      'args.every(isAlwaysInteger)',
      'true',
    ),
    tests: [...conformance, 'packages/metakit/test/time.test.ts'],
  },
  edit(
    'Kleene and absorbs a known false whatever the other operand',
    'ops/laws',
    "absorbing: { value: false, result: false, side: 'both', unlessRefused: true },",
    "absorbing: { value: false, result: null, side: 'both', unlessRefused: true },",
  ),
  {
    ...edit(
      'SQL compares operands of different kinds',
      'sqlOperators',
      'Result.flatMap(sameKind(id, kindsOf(id, args)), () => lower(args, ctx))',
      'lower(args, ctx)',
    ),
    tests: [...conformance, 'packages/metakit/test/sql-lowering.test.ts'],
  },
  edit(
    'Postgres binds a literal untyped',
    'sqlRender',
    "onSome: type => ['', `::${type}`] as const,",
    "onSome: () => ['', ''] as const,",
  ),
  edit(
    'Postgres casts a day to integer before a null month count decides',
    'sqlOperators',
    "    : q`(CASE WHEN ${joined(checks, ' OR ')} THEN NULL ELSE ${body} END)`",
    '    : body',
  ),
  edit(
    'residualize soundness draws unseeded environments',
    'conformance',
    '{ count: options?.samples ?? 60, seed }',
    '{ count: options?.samples ?? 60 }',
  ),
]
