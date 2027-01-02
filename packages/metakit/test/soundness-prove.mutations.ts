/**
 * Mutation specification for Highs H1-H16 of the 2026-12-06 prover & Abstract
 * soundness pass (`docs/design/metakit/probes/soundness-prove-2026-12-06.md`).
 * Run in one command:
 *   pnpm mutate packages/metakit/test/soundness-prove.mutations.ts
 */
const tests = ['packages/metakit/test/soundness-prove.test.ts']

const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})

export default [
  // H1: num.div and num.rem with onZero: 'null' may return null
  mutation(
    'H1: Abstract num.rem omits valued check for onZero: "null"',
    'abstract/ops.ts',
    '    valued: divRemValued(remOp, 2),',
    '    valued: () => true,',
  ),
  mutation(
    'H1: Z3 mayBeNull omits onZero: "null" check for num.div/num.rem',
    'prove/fits.ts',
    `        if (!refusesZero) return true`,
    `        if (false && !refusesZero) return true`,
  ),
  // H2: recordFits checks variant field types, finiteness, and refinements
  mutation(
    'H2: Abstract recordFits skips state.fits on variant fields',
    'abstract/stepCheck.ts',
    'verdict = kleeneAnd(verdict, fit)',
    'void fit',
  ),
  mutation(
    'H2: Z3 fitsScalarType skips integer check on Schema.Int variant field',
    'prove/transition.ts',
    '    return SchemaAST.isNumber(ast) && (!isInteger(ast) || isIntInShape(field, shape))',
    '    return SchemaAST.isNumber(ast)',
  ),
  // H3: recordFits checks If/Match nullability and union wrapper checks
  mutation(
    'H3: Abstract recordFits ignores wrapper checks on Schema.Union(...).check(...)',
    'abstract/stepCheck.ts',
    '  if (membersOf(held).checks.length > 0) {',
    '  if (false && membersOf(held).checks.length > 0) {',
  ),
  mutation(
    'H3: Abstract recordFits ignores nullable If condition',
    'abstract/stepCheck.ts',
    '      return !acceptsNull && !neverNull && !state.hasValue(cond)',
    '      return false && !acceptsNull && !neverNull && !state.hasValue(cond)',
  ),
  // H4: non-NaN non-finite numeric Schemas use IEEE-754 Float64
  mutation(
    'H4: Z3 declareVariables falls back to exact Real for non-finite numbers',
    'prove/lowerContext.ts',
    `    if (info.sort === 'real') {
      const f64 = z3.Float.sort64()`,
    `    if (info.sort === 'real') {
      if (!info.finite) return z3.Real.const(name)
      const f64 = z3.Float.sort64()`,
  ),
  // H5: Z3 propagates descendant NUL and NaN admissibility onto structs and unions
  mutation(
    'H5: Z3 nulOf treats every struct as textless',
    'prove/text.ts',
    `          (info.sort === 'int' ||
            info.sort === 'real' ||
            info.sort === 'bool' ||
            info.text.nulFree ||`,
    `          (info.sort === 'int' ||
            info.sort === 'real' ||
            info.sort === 'bool' ||
            info.sort === 'struct' ||
            info.text.nulFree ||`,
  ),
  mutation(
    'H5: Z3 readShape marks structs as NaN-free instead of calling astMayHoldNaN',
    'prove/shape.ts',
    `    info('struct', {
      nan: astMayHoldNaN(inner),
      text: { minLength: 0, maxLength: Infinity, nulFree: astNulFree(inner), modelled: true },
    })`,
    `    info('struct', {
      nan: false,
      text: { minLength: 0, maxLength: Infinity, nulFree: astNulFree(inner), modelled: true },
    })`,
  ),
  // H6: decideEqual compares eqFacts structurally, not by reference identity
  mutation(
    'H6: Abstract decideEqual compares eqFacts by === instead of structural Eq.isOp',
    'abstract/opsDecide.ts',
    '        const eq = Node.apply(Eq.isOp, [state.eqFacts.get(pk), literal])',
    '        const eq = state.eqFacts.get(pk) === literal',
  ),
  // H7: Sets.of deduplication after transition writes
  mutation(
    'H7: afterWrites substitutes raw list value on deduplicating Sets.of write',
    'abstract/afterWrites.ts',
    '      if (deduplicates === true && !nullOnly) {',
    '      if (false && deduplicates === true && !nullOnly) {',
  ),
  // H8: arr.count(Rows.patch(...)) does not discard patch refusals outside written top-level values
  mutation(
    'H8: Abstract countOfWritten collapses Rows.patch even when not an evaluated write',
    'abstract/lists.ts',
    `    if (isWritten && list.fold.id === 'patch') return countOf(list.over.list)`,
    `    if (list.fold.id === 'patch') return countOf(list.over.list)`,
  ),
  // H9: countBounds / hasValue on If(cond, list, append(list, elem)) checks cond and elem
  mutation(
    'H9: Abstract hasValue skips condition check on conditional append',
    'abstract/values.ts',
    '        if (!condValued) return false',
    '        if (false && !condValued) return false',
  ),
  // H10: runtime type checks on If conditions and Str.startsWith/endsWith/contains
  mutation(
    'H10: Abstract hasValue skips isBooleanNode check on If condition',
    'abstract/values.ts',
    `    If: ({ cond, then, otherwise }) =>
      isBooleanNode(this, cond) &&
      this.hasValue(cond) &&`,
    `    If: ({ cond, then, otherwise }) =>
      this.hasValue(cond) &&`,
  ),
  mutation(
    'H10: Abstract search omits isTextNode check for empty prefix/substring',
    'abstract/opsDecide.ts',
    `  operandsFit: (args, state) => args.every(arg => isTextNode(state, arg)),`,
    `  operandsFit: () => true,`,
  ),
  // H11: UTF-16 length band in Abstract fits
  mutation(
    'H11: Abstract checkMin refutes 1-codepoint astral string against isMinLength(2)',
    'abstract/fits.ts',
    'Verdict.isTrue(state.entailsLeq(length, lit(Math.ceil(checks.minLength / 2) - 1), false))',
    'Verdict.isTrue(state.entailsLeq(length, lit(checks.minLength - 1), false))',
  ),
  // H12: unsupported assumptions call state.drop visibly
  mutation(
    'H12: Abstract assumeLeq drops silently without calling state.drop',
    'abstract/entail.ts',
    `  } else {
    this.drop('unsupported', opName)
  }`,
    `  } else {
    // dropped silently
  }`,
  ),
  // H13: Opaque terms carry a free refusal flag in Z3
  mutation(
    'H13: Z3 lowerNode omits free refusal flag on Opaque terms',
    'prove/lowerNode.ts',
    '          refused: flagVar(`refused:${key}`),\n',
    '',
  ),
  // H14: pre-null operator screening runs before null strictness in Z3
  mutation(
    'H14: Z3 strictPreNull drops preNullRefuses before null strictness',
    'prove/lowerOpsSets.ts',
    '    const refused = z3.Or(ctx.anyRefused(args), preNullRefuses)',
    '    const refused = ctx.anyRefused(args)',
  ),
  // H15: nested Option is not unwrapped to scalar sort in prove/shape.ts
  {
    ...mutation(
      'H15: Z3 readShape unwraps nested Option to scalar sort',
      'prove/shape.ts',
      '  if (kernel.isNestedOption) {',
      '  if (false && kernel.isNestedOption) {',
    ),
    tests: [...tests, 'packages/metakit/test/prove-option-shape.test.ts'],
  },
  // H16: witnessText caps huge string lengths instead of crashing
  mutation(
    'H16: Z3 witnessText skips MAX_WITNESS_TEXT_LENGTH cap',
    'prove/witness.ts',
    '      if (!Number.isSafeInteger(size) || size < 0 || size > MAX_WITNESS_TEXT_LENGTH) {',
    '      if (!Number.isSafeInteger(size) || size < 0) {',
  ),
  // #755: a declared cardinality bounds no related slot evaluation reads
  {
    name: '#755: Z3 lowerRows trusts a relation cardinality as a bound on its rows',
    edits: [
      {
        file: '../src/prove/lowerRows.ts',
        find: '      solver.add(total.ge(0))\n',
        replace:
          "      solver.add(total.ge(0))\n      if (over.relation.cardinality === 'one') solver.add(total.eq(1))\n      else if (over.relation.cardinality === 'optional') solver.add(total.le(1))\n",
      },
    ],
    tests: ['packages/metakit/test/prove-related-cardinality.test.ts'],
  },
]
