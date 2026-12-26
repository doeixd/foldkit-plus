/**
 * Mutations for `Decimal.fromBigDecimal` and `Money.fromBigDecimal`:
 * `pnpm mutate packages/metakit/test/bigdecimal-domain.mutations.ts` checks
 * that a test fails for every one, including a mutation that rounds instead of
 * refusing excess fractional digits.
 */
const tests = ['packages/metakit/test/bigdecimal-domain.test.ts']

export default [
  {
    name: 'encode rounds excess fractional digits instead of refusing them',
    edits: [
      {
        file: '../src/domain/fixed.ts',
        find: '          const res = readBigDecimal(declaredScale, value)\n',
        replace:
          "          const res = readBigDecimal(declaredScale, BigDecimal.round(value, { scale: normalizedScale, mode: 'half-even' }))\n",
      },
    ],
    tests,
  },
  {
    name: 'encoded side drops metakit/domain annotation',
    edits: [
      {
        file: '../src/domain/fixed.ts',
        find: '  const encoded = Schema.Int.annotate(annotations)\n',
        replace: '  const encoded = Schema.Int\n',
      },
    ],
    tests,
  },
  {
    name: 'decoded side drops metakit/domain annotation',
    edits: [
      {
        file: '../src/domain/fixed.ts',
        find: '  const decoded = Schema.BigDecimal.annotate(annotations)\n',
        replace: '  const decoded = Schema.BigDecimal\n',
      },
    ],
    tests,
  },
  {
    name: 'decode uses scale 0 instead of declared scale',
    edits: [
      {
        file: '../src/domain/fixed.ts',
        find: '        decode: units => Effect.succeed(BigDecimal.make(BigInt(units), normalizedScale)),\n',
        replace: '        decode: units => Effect.succeed(BigDecimal.make(BigInt(units), 0)),\n',
      },
    ],
    tests,
  },
  {
    name: 'Money.fromBigDecimal skips empty currency code validation',
    edits: [
      {
        file: '../src/domain/money.ts',
        find: "  if (code.trim().length === 0) {\n    throw new Error('[metakit] Money.fromBigDecimal requires a non-empty currency code')\n  }\n",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'Decimal.fromBigDecimal skips scale validation',
    edits: [
      {
        file: '../src/domain/decimal.ts',
        find: "  Fixed.assertScale(scale, 'Decimal.fromBigDecimal')\n",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'Money.fromBigDecimal skips scale validation',
    edits: [
      {
        file: '../src/domain/money.ts',
        find: "  Fixed.assertScale(scale, 'Money.fromBigDecimal')\n",
        replace: '',
      },
    ],
    tests,
  },
]
