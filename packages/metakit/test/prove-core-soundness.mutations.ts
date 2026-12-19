const tests = ['packages/metakit/test/prove-core-soundness.test.ts']

export default [
  {
    name: 'H1: afterWrites ignores projected Sets.of deduplication on struct writes',
    edits: [
      {
        file: '../src/abstract/afterWrites.ts',
        find: '      if (!nullOnly && isSetPath !== undefined) {',
        replace: '      if (false && !nullOnly && isSetPath !== undefined) {',
      },
    ],
    tests,
  },
  {
    name: 'H2: isDistinctSetExpr treats arr.include as always distinct',
    edits: [
      {
        file: '../src/abstract/afterWrites.ts',
        find: "      if (op.id === 'arr.include' || op.id === 'arr.exclude') {\n        const [list, elem] = args\n        if (list !== undefined && isDistinctSetExpr(list, isSetPath)) return true",
        replace:
          "      if (op.id === 'arr.include' || op.id === 'arr.exclude') {\n        return true\n        const [list, elem] = args\n        if (list !== undefined && isDistinctSetExpr(list, isSetPath)) return true",
      },
    ],
    tests,
  },
  {
    name: 'H3: lowerRows guaranteedNonNullValue ignores nullable ancestor segments',
    edits: [
      {
        file: '../src/prove/lowerRows.ts',
        find: '    return fromAst !== undefined && segmentGuaranteedNonNull(fromAst, node.segments)',
        replace: '    return Option.exists(node.ast, ast => !absenceOf(ast).mayBeAbsent)',
      },
    ],
    tests,
  },
  {
    name: 'H4a: lowerOpsSets omits array/set operand check on arr.count',
    edits: [
      {
        file: '../src/prove/lowerOpsSets.ts',
        find: "      requireArray('arr.count', a!, node!)",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'H4b: text.ts omits text operand check on str.trim',
    edits: [
      {
        file: '../src/prove/text.ts',
        find: "      if (text!.kind !== 'text' && text!.kind !== 'null') {\n        throw unsupported(`${op.id} on non-text operand (${text!.kind})`)\n      }",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'H5: assumeEvaluated does not drop or mark bottom on num.div by zero',
    edits: [
      {
        file: '../src/abstract/facts.ts',
        find: "          if (divisor.lo === 0 && divisor.hi === 0 && this.hasValue(call.args[0]!)) {\n            this.markBottom()\n          } else if (divisor.lo <= 0 && divisor.hi >= 0) {\n            this.drop('unsupported', call.op.id)\n          }",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'M1: Prove.fn does not prefix options.facts with params',
    edits: [
      {
        file: '../src/prove/fn.ts',
        find: "      : { ...options, facts: options.facts.map(fact => prefixFact(fact, ['params'])) }",
        replace: '      : options',
      },
    ],
    tests,
  },
  {
    name: 'M2: Prove.fn witness replay skips encodeParams',
    edits: [
      {
        file: '../src/prove/fn.ts',
        find: '      } else if (isParams(paramsVal) && hasOptionValue(paramsVal)) {\n        const encoded = encodeParams(paramsVal)\n        if (Result.isFailure(encoded)) return false\n        inputForRun = encoded.success',
        replace: '      } else if (false) {',
      },
    ],
    tests,
  },
]
