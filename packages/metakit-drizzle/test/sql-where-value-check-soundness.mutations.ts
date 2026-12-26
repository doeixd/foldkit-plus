const tests = ['packages/metakit-drizzle/test/sql-where-value-check-soundness.test.ts']
const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  edit(
    'H1a: mayBeNaN skips arr.at element inspection',
    '../../metakit/src/passes/shape.ts',
    `        : op.id === 'arr.at'
          ? atElementMay(args, v => typeof v === 'number' && !Number.isFinite(v), astMayBeNaN)
          : op.returns === 'operand' && args.some(mayBeNaN),`,
    `        : op.returns === 'operand' && args.some(mayBeNaN),`,
  ),
  edit(
    'H1b: mayHoldNul skips arr.at element inspection',
    '../../metakit/src/passes/shape.ts',
    `        : op.id === 'arr.at'
          ? atElementMay(args, v => typeof v === 'string' && hasNul(v), astMayHoldNul)
          : op.returns === 'operand' && args.some(mayHoldNul),`,
    `        : op.returns === 'operand' && args.some(mayHoldNul),`,
  ),
  edit(
    'H2: lowerRows drops rewritePolicy claim gate on rows.reduce',
    '../../metakit/src/sqlLowering.ts',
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
    '../../metakit/src/sqlLowering.ts',
    `          numericFold(rows.fold.id) ||
            (screenPerRow && (valKind === 'number' || valKind === 'unknown')),`,
    `          numericFold(rows.fold.id) ||
            (related.fold === 'countDistinct' && (valKind === 'number' || valKind === 'unknown')),`,
  ),
  edit(
    'H3b: lowerRows skips per-row NUL screening on rows.reduce',
    '../../metakit/src/sqlLowering.ts',
    `          screenPerRow && (valKind === 'text' || valKind === 'unknown'),`,
    `          related.fold === 'countDistinct' && (valKind === 'text' || valKind === 'unknown'),`,
  ),
  edit(
    'H4: literalRules skips element checks inside a list, tuple, or set',
    '../../metakit/src/sqlCheckExact.ts',
    `    if (members.some(hasElementCheck)) {
      omit(at, 'element checks inside a list, tuple, or set')
    }`,
    ``,
  ),
]
