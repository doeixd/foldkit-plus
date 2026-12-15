const tests = ['packages/metakit/test/sql-where-value-check-soundness.test.ts']
const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit(
    'H1a: mayBeNaN skips arr.at element inspection',
    '../src/passes/shape.ts',
    `        : op.id === 'arr.at'
          ? atElementMay(args, v => typeof v === 'number' && !Number.isFinite(v), astMayBeNaN)
          : op.returns === 'operand' && args.some(mayBeNaN),`,
    `        : op.returns === 'operand' && args.some(mayBeNaN),`,
  ),
  edit(
    'H1b: mayHoldNul skips arr.at element inspection',
    '../src/passes/shape.ts',
    `        : op.id === 'arr.at'
          ? atElementMay(args, v => typeof v === 'string' && v.includes('\\u0000'), astMayHoldNul)
          : op.returns === 'operand' && args.some(mayHoldNul),`,
    `        : op.returns === 'operand' && args.some(mayHoldNul),`,
  ),
  edit(
    'H2: lowerRows drops rewritePolicy claim gate on rows.reduce',
    '../src/sqlLowering.ts',
    `    if (
      ctx.claim?.(op, 'commutative') !== true ||
      ctx.claim(op, 'associative') !== true ||
      ctx.claim(op, 'identity') !== true
    ) {
      return unsupported(
        \`rows.reduce over "\${Node.foreignName(op)}": requires rewritePolicy authorizing its commutative, associative, and identity claims\`,
        rows,
      )
    }`,
    ``,
  ),
  edit(
    'H3a: lowerRows skips per-row NaN screening on rows.reduce',
    '../src/sqlLowering.ts',
    `          numericFold(rows.fold.id) ||
            (screenPerRow && (valKind === 'number' || valKind === 'unknown')),`,
    `          numericFold(rows.fold.id) ||
            (related.fold === 'countDistinct' && (valKind === 'number' || valKind === 'unknown')),`,
  ),
  edit(
    'H3b: lowerRows skips per-row NUL screening on rows.reduce',
    '../src/sqlLowering.ts',
    `          screenPerRow && (valKind === 'text' || valKind === 'unknown'),`,
    `          related.fold === 'countDistinct' && (valKind === 'text' || valKind === 'unknown'),`,
  ),
  edit(
    'H4: collectAstRefinements skips SchemaAST.isArrays element checks',
    '../src/exprRules.ts',
    `  } else if (SchemaAST.isArrays(ast)) {
    const hasElementChecks = [...ast.elements, ...ast.rest].some(element => {
      const sub = collectAstRefinements(element, at, root)
      return sub.rules.length > 0 || sub.unread.length > 0
    })
    if (hasElementChecks) {
      unread.push({
        at,
        id: Option.none(),
        describe: 'element checks inside a list, tuple, or set',
      })
    }
  } else {`,
    `  } else {`,
  ),
]
