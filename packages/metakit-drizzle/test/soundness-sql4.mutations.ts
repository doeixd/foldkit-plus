/**
 * Mutations for H1–H8 of the fourth SQL and Drizzle soundness pass (2026-12-06).
 * Each mutation reverts one fix and must be killed by `soundness-sql4.test.ts`.
 * `pnpm mutate packages/metakit-drizzle/test/soundness-sql4.mutations.ts`.
 */
const tests = ['packages/metakit-drizzle/test/soundness-sql4.test.ts']

export default [
  {
    name: 'H1: lowerRows passes covered=true into bare EXISTS/NOT EXISTS for covered quantified folds',
    edits: [
      {
        file: '../../metakit/src/sqlLowering.ts',
        find: `  const where = lowerPart(
    whereNode,
    'truth',
    whereCheck.success,
    !quantified || whereCheck.success.length > 0,
  )`,
        replace: `  const where = lowerPart(whereNode, 'truth', whereCheck.success, true)`,
      },
    ],
    tests,
  },
  {
    name: 'H2: nullOnRefusal omits markUntyped on body before wrapping with refusal check',
    edits: [
      {
        file: '../../metakit/src/sqlBuilders.ts',
        find: '    : q`(CASE WHEN ${markUntyped(check)} THEN NULL ELSE ${markUntyped(body)} END)`',
        replace: '    : q`(CASE WHEN ${check} THEN NULL ELSE ${body} END)`',
      },
    ],
    tests,
  },
  {
    name: 'H3: normalizeNegativeZero omits + 0 for Postgres non-integer numeric expressions',
    edits: [
      {
        file: '../../metakit/src/sqlBuilders.ts',
        find: '    return Result.succeed(mayBeNegativeZero(dialect, isAlwaysInteger(node)) ? q`(${sql} + 0)` : sql)',
        replace: '    return Result.succeed(sql)',
      },
    ],
    tests,
  },
  {
    name: 'H3: normalizeNegativeZero allows unknown-kind non-list expression on Postgres',
    edits: [
      {
        file: '../../metakit/src/sqlBuilders.ts',
        find: "  return unsupported(\n    `${options?.context ?? 'toValue'}: \"${describeOperand(node)}\" has unknown kind on ${dialect === 'postgres' ? 'Postgres' : 'SQLite'}, so SQL cannot tell whether to normalize -0; provide a Schema-typed Path`,\n    node,\n  )",
        replace: '  return Result.succeed(sql)',
      },
    ],
    tests,
  },
  {
    name: 'H3: lowerStep skips normalizeNegativeZero on single-column writes',
    edits: [
      {
        file: '../../metakit/src/sqlStatements.ts',
        find: `    const normalized = normalizeNegativeZero(options.dialect, value, kept.success.value, {
      targetAst: singleAstAt(state, write.target),
      context: operator,
    })`,
        replace: `    const normalized = Result.succeed(kept.success.value)`,
      },
    ],
    tests,
  },
  {
    name: 'H3: lowerStep skips normalizeNegativeZero on whole-struct column writes',
    edits: [
      {
        file: '../../metakit/src/sqlStatements.ts',
        find: `        const normalized = normalizeNegativeZero(options.dialect, fieldNode, kept.success.value, {
          targetAst: singleAstAt(state, targetPath),
          context: operator,
        })`,
        replace: `        const normalized = Result.succeed(kept.success.value)`,
      },
    ],
    tests,
  },
  {
    name: 'H3: relatedSubquery omits + 0 on Postgres MIN/MAX',
    edits: [
      {
        file: '../../metakit/src/sqlRender.ts',
        find: `      const extremum =
        parts.dialect === 'postgres'
          ? \`(\${fold.toUpperCase()}("v") + 0)\`
          : \`\${fold.toUpperCase()}("v")\``,
        replace: `      const extremum = \`\${fold.toUpperCase()}("v")\``,
      },
    ],
    tests,
  },
  {
    name: 'H4: lowerPredicate skips boolean domain check',
    edits: [
      {
        // The check is the only way to a checked node, so a skip lives in the check.
        file: '../../metakit/src/sqlOperandKinds.ts',
        find: '  const fail = (got: string) =>',
        replace: `  if (operator === 'toWhere' || operator === 'toCheck' || operator === 'transition.when') return Result.succeed(checkedNode(arg))
  const fail = (got: string) =>`,
      },
    ],
    tests,
  },
  {
    name: 'H4: lowerRows skips boolean domain check on rows.where',
    edits: [
      {
        file: '../../metakit/src/sqlOperandKinds.ts',
        find: '  const fail = (got: string) =>',
        replace: `  if (operator === 'rows.where') return Result.succeed(checkedNode(arg))
  const fail = (got: string) =>`,
      },
    ],
    tests,
  },
  {
    name: 'H4: lowerStep skips boolean domain check on conditional emit.when',
    edits: [
      {
        file: '../../metakit/src/sqlStatements.ts',
        find: `    const whenDomain = checkArgDomain(operator, when, 'boolean')
    if (Result.isFailure(whenDomain))
      return Result.fail(atNode(whenDomain.failure, entry.when.value, when))`,
        replace: `    void when`,
      },
    ],
    tests,
  },
  {
    name: 'H5: checkArgDomain passes unknown operand kind as valid',
    edits: [
      {
        file: '../../metakit/src/sqlOperandKinds.ts',
        find: `  if (kind === 'unknown') {
    return unsupported(
      \`\${operator}: the kind of operand "\${describeOperand(arg)}" is not known from its Schema, which SQL needs to check as evaluation does (expected \${domain})\`,
      arg,
    )
  }`,
        replace: `  if (kind === 'unknown') return Result.succeed(undefined)`,
      },
    ],
    tests,
  },
  {
    name: 'H5: checkArgDomain skips list domain check for unknown-kind non-list operands',
    edits: [
      {
        file: '../../metakit/src/sqlOperandKinds.ts',
        find: `  if (domain === 'list') {
    return isListOrNullNode(arg) ? Result.succeed(checkedNode(arg)) : fail(operandKind(arg))
  }`,
        replace: `  if (false && domain === 'list') {
    return isListOrNullNode(arg) ? Result.succeed(checkedNode(arg)) : fail(operandKind(arg))
  }`,
      },
    ],
    tests,
  },
  {
    name: 'H6: astMayHoldNul ignores SchemaAST.isEnum members containing NUL',
    edits: [
      {
        file: '../../metakit/src/passes/shape.ts',
        find: `      (SchemaAST.isEnum(member) &&
        member.enums.some(([, value]) => typeof value === 'string' && hasNul(value))),`,
        replace: `      false,`,
      },
    ],
    tests,
  },
  {
    name: 'H7: foreign Call lowering skips foreignCallArgsWithin check',
    edits: [
      {
        file: '../../metakit/src/sqlLowering.ts',
        find: `        if (!foreignCallArgsWithin(op, args)) {
          return unsupported(
            \`\${Node.foreignName(op)}: an argument of it is not known to be within its argument Schema\`,
            current,
          )
        }`,
        replace: `        if (false && !foreignCallArgsWithin(op, args)) {
          return unsupported('')
        }`,
      },
    ],
    tests,
  },
  {
    name: 'H7: lowerRows reduce skips reduceInputWithin check',
    edits: [
      {
        file: '../../metakit/src/sqlLowering.ts',
        find: `    if (Option.isSome(rows.value) && !reduceInputWithin(op, rows.value)) {
      return unsupported(
        \`rows.reduce over "\${Node.foreignName(op)}": element "\${describeOperand(rows.value.value)}" is not proven within its declared argument Schema\`,
        rows.value.value,
      )
    }`,
        replace: `    if (false && Option.isSome(rows.value) && !reduceInputWithin(op, rows.value)) {
      return unsupported('')
    }`,
      },
    ],
    tests,
  },
  {
    name: 'H7: foreignMayBeNaN trusts op.result without checking args.some(mayBeNaN)',
    edits: [
      {
        file: '../../metakit/src/passes/shape.ts',
        find: `    !foreignCallArgsWithin(op, args) ||
    args.some(mayBeNaN))`,
        replace: `    !foreignCallArgsWithin(op, args))`,
      },
    ],
    tests,
    survives:
      'a foreign number result is held to its Schema by the single emitter (NaN and the infinities read as NULL) whether or not the call is marked possibly NaN, so the argument check adds no refusal or guard that a test can see',
  },
  {
    name: 'H8: lowerRem defaults invalid onZero to refuse instead of rejecting',
    edits: [
      {
        file: '../../metakit/src/sqlIntegerDivision.ts',
        find: `  const onZeroResult = readOnZero('num.rem', onZeroNode, true)
  if (Result.isFailure(onZeroResult)) return Result.fail(onZeroResult.failure)
  const onZero = onZeroResult.success`,
        replace: `  const onZero =
    Node.$is('Lit')(onZeroNode) && isOnZero(onZeroNode.value) ? onZeroNode.value : 'refuse'`,
      },
    ],
    tests,
  },
  {
    name: 'H8: integerDivisionSafe omits onZeroOk validation for num.div and num.rem',
    edits: [
      {
        file: '../../metakit/src/passes/shape.ts',
        find: `  return modeOk && onZeroOk && zeroSafe`,
        replace: `  return modeOk && zeroSafe`,
      },
    ],
    tests,
  },
]
