/**
 * `pnpm mutate packages/metakit/test/small-agreement-terms.mutations.ts`: per
 * reader of a value's read forms, refusal and its order, and numeric and
 * text portability, one mutation that breaks its use of the row's kernel (or
 * its own copy, where its cell names one), each killed by the agreement on
 * every small input for that row (W12 item 74's done-when).
 */
/** The read-forms test of the readers in `part`. */
const readForms = (part: 'evaluators' | 'provers' | 'databases') => [
  `packages/metakit/test/small-agreement-read-forms-${part}.test.ts`,
]
const refusal = ['packages/metakit/test/small-agreement-refusal.test.ts']
const portability = ['packages/metakit/test/small-agreement-portability.test.ts']
// The step readers whose own copy of refusal and its order is a step's (the
// abstract checker's replay, the prover's), held by the rows as steps.
const steps = ['packages/metakit/test/small-agreement.test.ts']

export default [
  {
    // What `node:sqlite` itself does on Node 22 and 24.
    name: 'SQLite: a text is cut at its first NUL',
    edits: [
      {
        file: './support/termAgreement.ts',
        find: 'cell instanceof Uint8Array ? utf8.decode(cell) : cell',
        replace: "cell instanceof Uint8Array ? utf8.decode(cell).split('\\0')[0] : cell",
      },
    ],
    tests: refusal,
  },
  // A value's read forms.
  {
    name: 'read forms: evaluation reads the value last read by its runtime shape',
    edits: [
      {
        file: '../src/pathRead.ts',
        find: '  const leaf = safeHeldAt(current, formAt(forms, segments.length), reads)',
        replace: "  const leaf = safeHeldAt(current, 'storage', reads)",
      },
    ],
    tests: readForms('evaluators'),
  },
  {
    // A page holds plain data, so the compiled read's form matters where it opens an `Option`.
    name: 'read forms: the compiled read takes every position as exact, opening no Option',
    edits: [
      {
        file: '../src/compileNode.ts',
        find: "const form: Node.HeldRead = isOpt ? 'option' : formAt(path.forms.positions, offset + position)",
        replace: "const form: Node.HeldRead = 'exact'",
      },
    ],
    tests: readForms('evaluators'),
  },
  {
    name: 'read forms: the loaded term reads a path without its forms',
    edits: [
      {
        file: '../src/interpreterPrepare.ts',
        find: 'readSegments(env, segments, reads, forms, rows)',
        replace: 'readSegments(env, segments, reads, undefined, rows)',
      },
    ],
    tests: readForms('evaluators'),
  },
  {
    name: 'read forms: residualize looks a path up without its forms',
    edits: [
      {
        file: '../src/ops/residualize.ts',
        find: 'Option.match(lookupRead(env, path, reads), {',
        replace: 'Option.match(lookupRead(env, { ...path, forms: undefined }, reads), {',
      },
    ],
    tests: readForms('evaluators'),
  },
  {
    name: 'read forms: the judge looks a path up without its forms',
    edits: [
      {
        file: '../src/ops/judge.ts',
        find: 'Option.getOrElse(lookupRead(env, path, walk), () =>',
        replace: 'Option.getOrElse(lookupRead(env, { ...path, forms: undefined }, walk), () =>',
      },
    ],
    tests: readForms('evaluators'),
  },
  {
    name: 'read forms: the abstract checker reads a field that may hold no value as always holding one',
    edits: [
      {
        file: '../src/abstract/fields.ts',
        find: '  const nullable = under || noValue || optional',
        replace: '  const nullable = under || optional',
      },
    ],
    tests: readForms('provers'),
  },
  {
    name: 'read forms: the prover reads every field as holding a value, whatever its form',
    edits: [
      {
        file: '../src/prove/shape.ts',
        find: '  const absent = absentForms(ast)\n  const kernel = absenceOf(ast)\n  const { noValue, absentWrite } = mayHold(ast)',
        replace:
          '  const absent = absentForms(Schema.Never.ast)\n  const kernel = absenceOf(ast)\n  const { absentWrite } = mayHold(ast)\n  const noValue = false',
      },
    ],
    tests: readForms('provers'),
    survives:
      "the CI scope gives the solver 100 ms a goal, and Z3 answers none of these within it (a probe: 'Struct({ a: NullOr(Int) })', \"a has a value\" is Unknown at 100 ms, False with the witness a = null at 2 s); every True the prover gives here is Tier 3's, which reads absence through mayHold. Owed: a kill at the nightly scope's 2 s",
  },
  {
    name: 'read forms: SQL reads a nested place from a column its path does not name',
    edits: [
      {
        file: '../src/sqlText.ts',
        find: "export const defaultColumn: ColumnName = segments => quoteIdent(segments.join('_'))",
        replace:
          "export const defaultColumn: ColumnName = segments => quoteIdent(segments.slice(-1).join('_'))",
      },
    ],
    tests: readForms('databases'),
  },

  // Refusal and its order.
  {
    name: 'refusal order: evaluation passes on the last refused operand, not the first',
    edits: [
      {
        file: '../src/nodeOps.ts',
        find: '    for (let index = 0; index < values.length; index++)\n      if (isRefusal(values[index])) return values[index]',
        replace:
          '    for (let index = values.length - 1; index >= 0; index--)\n      if (isRefusal(values[index])) return values[index]',
      },
    ],
    tests: refusal,
  },
  {
    name: "refusal order: the compiled arithmetic answers null before its operands' screen",
    edits: [
      {
        file: '../src/loweredOps.ts',
        find: '  finite(id, args)\n  if (includes(args, null)) return null',
        replace: '  if (includes(args, null)) return null\n  finite(id, args)',
      },
    ],
    tests: refusal,
  },
  {
    name: 'refusal order: the loaded If reads a refused condition as one of another type',
    edits: [
      {
        file: '../src/interpreterPrepare.ts',
        find: '          if (c === null || Node.isRefusal(c)) return c',
        replace: '          if (c === null) return c',
      },
    ],
    tests: refusal,
  },
  {
    name: 'refusal order: residualize folds a call to null beside an operand that may refuse',
    edits: [
      {
        file: '../src/ops/residualize.ts',
        find: '        if (nullBesideUnrefused(residual, op, nextArgs)) {',
        replace:
          "        if (op.nulls === 'strict' && nextArgs.some(arg => Node.$is('Lit')(arg) && arg.value === null)) {",
      },
    ],
    tests: refusal,
  },
  {
    name: 'refusal order: the judge answers null beside an operand that may refuse',
    edits: [
      {
        file: '../src/ops/judge.ts',
        find: '        if (nullBesideUnrefused(view, op, judged)) return null',
        replace:
          "        if (op.nulls === 'strict' && judged.some(each => each === null)) return null",
      },
    ],
    tests: refusal,
  },
  {
    name: 'refusal order: SQL lets null.coalesce pass a refused first operand by',
    edits: [
      {
        file: '../src/sqlOperators.ts',
        find: "absorb('null.coalesce', [args[0]!], ctx, inner =>",
        replace: "absorb('null.coalesce', [], ctx, inner =>",
      },
    ],
    tests: refusal,
  },
  {
    name: 'refusal order: the abstract checker takes a number no refusal can come of, so a refused sum has a value',
    edits: [
      {
        file: '../src/abstract/fields.ts',
        find: '      finite: isFiniteNumber(only),',
        replace: '      finite: true,',
      },
    ],
    tests: refusal,
  },
  {
    name: "refusal order: the prover counts no step's refusal against the transition",
    edits: [
      {
        file: '../src/prove/transition.ts',
        find: "          if (stepped.failure.why._tag !== 'Invalid') return false",
        replace: '          return false',
      },
    ],
    tests: steps,
    survives:
      "the steps' replay holds a True to the reference, and every step of this row where the reference refuses as Invalid is one the prover answers False or Unknown before this check is asked (the written check on b >= 0: False with a witness). Owed: a step whose Invalid only this check sees",
  },

  // Numeric and text portability.
  {
    name: 'portability: evaluation compares text holding a NUL, and NaN',
    edits: [
      {
        file: '../src/ops/eq.ts',
        find: "    Node.refusedForEquality('eq.is', args) ??",
        replace: '',
      },
    ],
    tests: portability,
  },
  {
    name: 'portability: evaluation adds NaN and an infinity',
    edits: [
      {
        file: '../src/ops/arith.ts',
        find: "  refuses: /* @__PURE__ */ notFinite('num.add'),",
        replace: '',
      },
    ],
    tests: portability,
  },
  {
    name: 'portability: the compiled arithmetic computes over NaN and an infinity',
    edits: [{ file: '../src/loweredOps.ts', find: '  finite(id, args)\n', replace: '' }],
    tests: portability,
  },
  {
    name: 'portability: the loaded Match looks a NUL subject up among its cases',
    edits: [
      {
        file: '../src/interpreterPrepare.ts',
        find: "if (typeof target === 'string' && !hasNul(target)) {",
        replace: "if (typeof target === 'string') {",
      },
    ],
    tests: portability,
  },
  {
    name: 'portability: residualize takes every read as portable, so a rewrite into eq.is moves a NaN refusal',
    edits: [
      {
        file: '../src/ops/residualize.ts',
        find: "  isRead: Node.$is('Path'),\n  isPortableRead,",
        replace: "  isRead: Node.$is('Path'),\n  isPortableRead: () => true,",
      },
    ],
    tests: portability,
  },
  {
    name: 'portability: the judge takes every operand as portable and unrefusable, so a rewrite into eq.is moves a NaN refusal',
    edits: [
      {
        file: '../src/ops/leftover.ts',
        find: '      ? judged.path !== undefined && isPortableRead(judged.path)',
        replace: '      ? judged.path !== undefined',
      },
      {
        file: '../src/ops/leftover.ts',
        find: '  cannotRefuse: judged => (isLeftover(judged) ? judged.cannotRefuse : admitted(judged)),',
        replace: '  cannotRefuse: () => true,',
      },
    ],
    tests: portability,
    survives:
      "unexplained: neither the judge's portable-read nor its cannot-refuse test changes a verdict this row's terms reach (residualize's twin is killed). Owed: a term that reaches the judge's rewrite of eq.in over one candidate with its operand unknown, or the finding that the judge takes no such rewrite",
  },
  {
    name: 'portability: the abstract checker takes every number a Schema admits as finite',
    edits: [
      {
        file: '../src/abstract/fields.ts',
        find: '      finite: isFiniteNumber(only),',
        replace: '      finite: true,',
      },
    ],
    tests: portability,
  },
  {
    name: 'portability: the prover takes every real a Schema admits as finite and never NaN',
    edits: [
      {
        file: '../src/prove/shape.ts',
        find: "    return info('real', { nan, finite: !nan && !is(Infinity) && !is(-Infinity) })",
        replace: "    return info('real', { nan: false, finite: true })",
      },
    ],
    tests: portability,
    survives:
      "as the prover's read-forms mutation: Z3 answers no goal of this row within the CI scope's 100 ms (a probe: 'Struct({ v: Number })', \"v + 0 has a value\" is Unknown at 100 ms, False at 2 s), and at 1 s the sweep replays 299 answers against 285 at 100 ms, for twice the time. Owed: a kill at the nightly scope",
  },
  {
    name: 'portability: SQL writes a text literal holding a NUL',
    edits: [
      {
        file: '../src/sqlPieces.ts',
        find: "    return hasNul(value) ? Option.some('text literal holds a NUL character') : Option.none()",
        replace: '    return Option.none()',
      },
    ],
    tests: portability,
  },

  // Calibration (item 74 (f)): a past defect of these rows, its fix taken back.
  {
    name: "calibration #907: partial evaluation takes a rewrite into another operation whatever it refuses, moving the refusal's place",
    edits: [
      {
        file: '../src/ops/laws.ts',
        find: '    if (Option.isSome(own) && keepsPlace(view, own.value)) return own',
        replace: '    if (Option.isSome(own)) return own',
      },
    ],
    tests: portability,
  },

  // The floors: a row that draws no refusal of a kind, or fewer values, says so.
  ...[
    ['past the safe range', "      operand('x + 1', call('num.add', x, lit(1)), 1),\n"],
    ['by a number that is not finite', "      operand('1 / x', call('num.div', lit(1), x), 1),\n"],
    [
      'by a NUL',
      String.raw`      operand('"a\\0b" ++ s', call('str.concat', lit('a\u0000b'), s), 1),`,
    ],
    ['by a name no case meets', "cases: [['a', lit('y')]]"],
  ].map(([what = '', find = '']) => ({
    name: `the refusal row draws no operand refused ${what}`,
    edits: [
      {
        file: './support/smallTerms.ts',
        find,
        replace: find.startsWith('cases') ? "cases: [['a', lit('y')], ['b', lit('y')]]" : '',
      },
    ],
    tests: refusal,
  })),
  {
    name: 'the portability row leaves out the literals',
    edits: [
      {
        file: './small-agreement-portability.test.ts',
        find: 'portabilityFamilies(scope.valueSize)',
        replace: 'portabilityFamilies(scope.valueSize).slice(0, -1)',
      },
    ],
    tests: portability,
  },
  {
    name: 'the portability row leaves out the options, whose absence reads as null',
    edits: [
      {
        file: './small-agreement-portability.test.ts',
        find: 'portabilityFamilies(scope.valueSize)',
        replace:
          "portabilityFamilies(scope.valueSize).filter(each => !each.label.includes('Option('))",
      },
    ],
    tests: portability,
  },
  ...[
    { row: 'read-forms', tests: readForms('evaluators') },
    { row: 'portability', tests: portability },
  ].map(({ row, tests }) => ({
    name: `the ${row} row asks no value its Schema refuses`,
    edits: [
      {
        file: './support/termAgreement.ts',
        find: '  const envs = family.admittedOnly === true ? covered : records',
        replace: '  const envs = covered',
      },
    ],
    tests,
  })),
]
