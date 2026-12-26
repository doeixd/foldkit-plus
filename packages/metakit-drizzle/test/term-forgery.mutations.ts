const tests = ['packages/metakit-drizzle/test/term-forgery.test.ts']

export default [
  {
    name: 'term: a value is a term where it carries the mark',
    edits: [
      {
        file: '../../metakit/src/term.ts',
        find: "  return kind === 'term' || kind === 'path'",
        replace:
          "  return kind !== undefined || (typeof value === 'object' || typeof value === 'function') && value !== null && ExprTypeId in value",
      },
    ],
    tests,
  },
  {
    name: 'term: a literal holding a claimed term is refused only as an odd literal',
    edits: [
      {
        file: '../../metakit/src/ops/core.ts',
        find: '    : claimsTerm(value)\n      ? `must not hold ${NOT_MADE_HERE}`\n      : ',
        replace: '    : ',
      },
    ],
    tests,
  },
  {
    name: 'term: a node is read off any value',
    edits: [
      {
        file: '../../metakit/src/term.ts',
        find: '  if (!isExpr(expr)) throw new Error(`[metakit] refused ${NOT_MADE_HERE}`)\n  return expr.node',
        replace: '  return expr.node',
      },
    ],
    tests,
  },
  {
    name: 'term: a reader evaluates the node of any value',
    edits: [
      {
        file: '../../metakit/src/exprRead.ts',
        find: '  if (!isExpr(expr)) return notMadeTerm()\n',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'term: a data-first list call takes a claimed term for its options',
    edits: [
      {
        file: '../../metakit/src/ops/arr.ts',
        find: ' || claimsTerm(args[0])',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'term: a path can be changed after it is made',
    edits: [
      {
        file: '../../metakit/src/path.ts',
        find: "made('path', path)",
        replace: "made('path', path, {})",
      },
    ],
    tests,
  },
  {
    name: 'term: readiness reads the node of any value',
    edits: [
      {
        file: '../../metakit/src/languageReadiness.ts',
        find: 'let root = nodeOf(expr)',
        replace: 'let root = expr.node',
      },
    ],
    tests,
  },
  {
    name: 'term: the check of partial evaluation reads the node of any value',
    edits: [
      {
        file: '../../metakit/src/conformance.ts',
        find: 'const node = nodeOf(expr)',
        replace: 'const node = expr.node',
      },
    ],
    tests,
  },
]
