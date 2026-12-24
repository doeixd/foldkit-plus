/**
 * Mutation specification for `test/prove-review-fixes.test.ts`:
 * each mutation reverts one soundness fix and verifies that the review-fix suite kills it.
 */
const tests = ['packages/metakit/test/prove-review-fixes.test.ts']

export default [
  {
    name: '1. non-integer float literal lowers to exact Z3 Real',
    edits: [
      {
        file: '../src/prove/lowerTerms.ts',
        find: "      const fp = z3.Float.val(value, f64)\n      fpLiterals.set(fp, value)\n      return present(fp, 'num')",
        replace: "      return present(z3.Real.val(value), 'num')",
      },
    ],
    tests,
  },
  {
    name: '2a. mergeKind collapses mixed num/text kinds to other',
    edits: [
      {
        file: '../src/prove/lowerTerms.ts',
        find: 'throw unsupported(`mixed branch kinds ${a} and ${b}`)',
        replace: "return 'other'",
      },
    ],
    tests,
  },
  {
    name: '2b. Match permits kind === other',
    edits: [
      {
        file: '../src/prove/lowerNode.ts',
        find: "if (!z3.isArith(target.value) || (target.kind !== 'text' && target.kind !== 'null')) {",
        replace:
          "if (!z3.isArith(target.value) || target.kind === 'num' || target.kind === 'bool') {",
      },
    ],
    tests,
  },
  {
    name: '3. elementAt drops index expression on empty fixed tuple',
    edits: [
      {
        file: '../src/prove/lowerLists.ts',
        find: `    if (length === 0) {
      return Node.If({
        cond: Node.Call({ op: isOp, args: [index, Node.Lit({ value: 0 })] }),
        then: Node.Lit({ value: null }),
        otherwise: Node.Lit({ value: null }),
      })
    }`,
        replace: '    if (length === 0) return Node.Lit({ value: null })',
      },
    ],
    tests,
  },
  {
    name: '4. arr.with position write skips lowering operands',
    edits: [
      {
        file: '../src/prove/lowerNode.ts',
        find: "          for (const arg of args) lower(arg)\n          return present(z3.Real.const(`list:${Node.termKey(node)}`), 'other')",
        replace: "          return present(z3.Real.const(`list:${Node.termKey(node)}`), 'other')",
      },
    ],
    tests,
  },
  {
    name: '5. rows.sum omits per-element unsafe-integer check',
    edits: [
      {
        file: '../src/prove/lowerLists.ts',
        find: '          elementUnsafe.push(z3.And(active, unsafe(value)))',
        replace: '          void active',
      },
    ],
    tests,
  },
  {
    name: '6. arr.count(arr.append(...)) rewrites Keyed lists unconditionally',
    edits: [
      {
        file: '../src/prove/lowerNode.ts',
        find: '          appended.args.length === 2 &&\n          !mayBeKeyed(appended.args[0]!)',
        replace: '          appended.args.length === 2',
      },
    ],
    tests,
  },
  {
    name: '7. keysDistinct omits base-list identity check',
    edits: [
      {
        file: '../src/prove/transition.ts',
        find: "      !Node.$is('Path')(value.args[0]!) ||\n      readName(value.args[0]!) !== Path.format(list.segments) ||",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: '8a. writtenFits skips listFits for unchecked arrays',
    edits: [
      {
        file: '../src/prove/fits.ts',
        find: '  if (membersDroppingChecks(info.ast).some(SchemaAST.isArrays)) {\n    return guardNull(info, value, shape, listFits(info.ast, value, shape))\n  }',
        replace:
          '  if (membersDroppingChecks(info.ast).some(SchemaAST.isArrays) && (info.ast.checks ?? []).length > 0) {\n    return guardNull(info, value, shape, listFits(info.ast, value, shape))\n  }',
      },
    ],
    tests,
  },
  {
    name: '8b. shape.ts drops Sets.of declaration checks',
    edits: [
      {
        file: '../src/prove/shape.ts',
        find: '        current = setListWithChecks(current, set.value.list)',
        replace: '        current = set.value.list',
      },
    ],
    tests,
  },
  {
    name: '8c. copyFits skips leaf type check',
    edits: [
      {
        file: '../src/prove/transition.ts',
        find: "      } else if (\n        !(info.sort === 'int' && source.sort === 'real') &&\n        !fitsScalarType(info.ast, read, shape)\n      ) {\n        throw unlike()\n      }",
        replace: '      }',
      },
    ],
    tests,
  },
  {
    name: '9. writtenFits omits U+FFFD lone-surrogate guard',
    edits: [
      {
        file: '../src/prove/fits.ts',
        find: "      info.sort === 'text' &&\n      info.literals.some(item => typeof item === 'string' && item.includes('\\uFFFD'))",
        replace: '      false',
      },
    ],
    tests,
  },
  {
    name: '10a. Prove.fn allows Option return Schema',
    edits: [
      {
        file: '../src/prove/fn.ts',
        find: "          if (info.isOption === true) {\n            throw unsupported(\n              'a function return or obligation Schema expecting an Option (expression evaluation unwraps Options)',\n            )\n          }",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: '10b. Prove.fn allows Sets.of return Schema',
    edits: [
      {
        file: '../src/prove/fn.ts',
        find: "          if (info.distinct === true) {\n            throw unsupported(\n              'a function return or obligation Schema expecting a ReadonlySet (expression evaluation produces arrays)',\n            )\n          }",
        replace: '',
      },
    ],
    tests,
  },
  {
    name: '10c. Prove.fn omits unionFits on mixed literal unions',
    edits: [
      {
        file: '../src/prove/fn.ts',
        find: '            ...unionFits(info, value, shape),',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: '10d. Prove.fn treats phase:params decode failure as counterexample',
    edits: [
      {
        file: '../src/prove/fn.ts',
        find: '      if (Result.isSuccess(decodeParams(paramsVal))) {\n        inputForRun = paramsVal\n      } else if (hasOptionValue(paramsVal)) {\n        // `refute` replays only a witness whose params are in their domain (`valid`): its Type form, encoded.\n        const encoded = encodeParams(paramsVal)\n        if (Result.isFailure(encoded)) return false\n        inputForRun = encoded.success\n      } else {\n        return false\n      }',
        replace: '      inputForRun = paramsVal',
      },
    ],
    tests,
  },
]
