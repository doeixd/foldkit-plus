/**
 * Mutations for the `Sql.toUpdate` answering-reader soundness fixes (H1–H5, M1–M2, L1–L2).
 * `pnpm mutate packages/metakit/test/sql-toupdate-soundness.mutations.ts`.
 */
const test = 'packages/metakit/test/sql-toupdate-soundness.test.ts'

export default [
  {
    name: 'H1a: neverNull uses !absenceOf(ast).mayBeAbsent instead of witnesses',
    edits: [
      {
        file: '../src/sqlStatements.ts',
        find: 'Path: () => Option.exists(statePlace(term, root, prefix), witnesses),',
        replace:
          'Path: () => Option.exists(statePlace(term, root, prefix), ast => !absenceOf(ast).mayBeAbsent),',
      },
    ],
    tests: [test],
  },
  {
    name: 'H1b: fitOf skips operandKind check on Number target',
    edits: [
      {
        file: '../src/sqlStatements.ts',
        find: "    Number: ({ rules }) => {\n      if (kind !== 'number' && kind !== 'null') return Option.none()",
        replace: '    Number: ({ rules }) => {',
      },
    ],
    tests: [test],
  },
  {
    name: 'H1c: fitOf skips operandKind check on Text target',
    edits: [
      {
        file: '../src/sqlStatements.ts',
        find: "    Text: ({ rules }) => {\n      if (kind !== 'text' && kind !== 'null') return Option.none()",
        replace: '    Text: ({ rules }) => {',
      },
    ],
    tests: [test],
  },
  {
    name: 'H2: fitOf disables Postgres NaN upper-bound handling',
    edits: [
      {
        file: '../src/sqlStatements.ts',
        find: "      const nanAllowed =\n        dialect === 'postgres' &&\n        mayBeNaN(term) &&\n        !int &&\n        !rules.some(rule => Rule.$is('Finite')(rule) || Rule.$is('Min')(rule))",
        replace: '      const nanAllowed = false',
      },
    ],
    tests: [test],
  },
  {
    name: 'H3: writtenScreen integer check uses ABS instead of safeInteger BETWEEN',
    edits: [
      {
        file: '../src/sqlStatements.ts',
        find: "          fit.value.integer\n            ? Option.map(\n                kindCheckPredicate('int', q`(${value})`, options.dialect),\n                rule => q`((${value}) IS NULL OR ${rule})`,\n              )\n            : Option.none(),",
        replace:
          '          fit.value.integer\n            ? Option.some(\n                q`((${value}) IS NULL OR ((${value}) = ROUND(${value}) AND ABS(${value}) <= ${String(Number.MAX_SAFE_INTEGER)}))`,\n              )\n            : Option.none(),',
      },
    ],
    tests: [test],
  },
  {
    name: 'H4a: stepAdmits skips admission and passes live input through',
    edits: [
      {
        file: '../src/sqlStatements.ts',
        find: "      case 'Input': {\n        const admitted = admission(\n          transition.keeps.input,\n          transition.accepts.input,\n          admittedInput,\n          stage,\n          Why.Input(),\n        )\n        if (Result.isFailure(admitted)) return Result.fail(admitted.failure)\n        // cast: the copy the input's whole check made, of the input's type\n        admittedInput = admitted.success as Input\n        break\n      }",
        replace: "      case 'Input': {\n        break\n      }",
      },
    ],
    tests: [test],
  },
  {
    name: 'H4b: toKeyedUpdate skips admission and passes live input',
    edits: [
      {
        file: '../src/sqlKeyed.ts',
        find: "  const admittedInput = admission(\n    transition.keeps.input,\n    transition.accepts.input,\n    input,\n    'Input',\n    Why.Input(),\n  )\n  if (Result.isFailure(admittedInput)) return Result.fail(admittedInput.failure)",
        replace: '  const admittedInput = Result.succeed(input)',
      },
    ],
    tests: [test],
  },
  {
    name: 'H5: whereId skips sameKind and struct/list checks',
    edits: [
      {
        file: '../src/sqlPipeline.ts',
        find: "          const checked = sameKind('whereId', [\n            [field, astOperandKind(fieldAst.value)],\n            [String(value), ofValue(value)],\n          ])\n          if (Result.isFailure(checked)) return Result.fail(checked.failure)",
        replace: '',
      },
    ],
    tests: [test],
  },
  {
    name: 'M1: lowerUpdate omits holdsSymbol guard on admitted input',
    edits: [
      {
        file: '../src/sqlStatements.ts',
        find: '    if (holdsSymbol(admitted.input)) {',
        replace: '    if (false) {',
      },
    ],
    tests: [test],
  },
  {
    name: 'M2: lowerStep appends writtenScreen bare instead of gating inside CASE',
    edits: [
      {
        file: '../src/sqlStatements.ts',
        find: "  if (screen.success.length > 0 && keptRefusals.length > 0) {\n    refusals.push(\n      q`(CASE WHEN (${joined(keptRefusals, ' OR ')}) THEN ${sqlBool(options.dialect, true)} ELSE ${screen.success} END)`,\n    )\n  } else {\n    refusals.push(screen.success)\n  }",
        replace: '  refusals.push(screen.success)',
      },
    ],
    tests: [test],
  },
  {
    name: 'L1: lowerUpdate drops foreign and rewritePolicy from specializingFront',
    edits: [
      {
        file: '../src/sqlStatements.ts',
        find: '          partial: { input: admitted.input, supplied: admitted.supplied },\n          foreign: claim?.implementations,\n          rewritePolicy: claim?.rewritePolicy,',
        replace: '          partial: { input: admitted.input, supplied: admitted.supplied },',
      },
    ],
    tests: [test],
  },
  {
    name: 'L2: updateGuard omits parentheses around when',
    edits: [
      {
        file: '../src/sqlStatements.ts',
        find: '  refused.length === 0\n    ? when\n    : q`(${when}) AND NOT COALESCE((${refused}), ${sqlBool(dialect, false)})`',
        replace:
          '  refused.length === 0\n    ? when\n    : q`${when} AND NOT COALESCE((${refused}), ${sqlBool(dialect, false)})`',
      },
    ],
    tests: [test],
  },
]
