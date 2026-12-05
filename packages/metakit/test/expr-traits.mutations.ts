/**
 * Mutations for `Equal`, `Hash`, and `Inspectable` on `Expr` and `Path`:
 * `pnpm mutate packages/metakit/test/expr-traits.mutations.ts`
 */
const tests = ['packages/metakit/test/expr-traits.test.ts']

export default [
  {
    name: 'exprProto Equal drops Node.key comparison',
    edits: [
      {
        file: '../src/ops/core.ts',
        find: '    return isExpr(that) && Node.key(this.node) === Node.key(that.node)',
        replace: '    return isExpr(that)',
      },
    ],
    tests,
  },
  {
    name: 'exprProto Equal drops isExpr guard',
    edits: [
      {
        file: '../src/ops/core.ts',
        find: '    return isExpr(that) && Node.key(this.node) === Node.key(that.node)',
        replace: '    return true',
      },
    ],
    tests,
  },
  {
    name: 'exprProto Hash ignores Node.key',
    edits: [
      {
        file: '../src/ops/core.ts',
        find: '  [Hash.symbol](this: { readonly node: Node.Node }): number {\n    return Hash.string(Node.key(this.node))\n  },',
        replace:
          '  [Hash.symbol](this: { readonly node: Node.Node }): number {\n    return Hash.random(this)\n  },',
      },
    ],
    tests,
  },
  {
    name: 'exprProto Inspectable NodeInspectSymbol returns wrong string',
    edits: [
      {
        file: '../src/ops/core.ts',
        find: '  [Inspectable.NodeInspectSymbol](this: { readonly node: Node.Node }) {\n    return `Expr(${Node.key(this.node)})`\n  },',
        replace:
          "  [Inspectable.NodeInspectSymbol](this: { readonly node: Node.Node }) {\n    return 'Expr()'\n  },",
      },
    ],
    tests,
  },
  {
    name: 'pathProto Equal drops Node.key comparison',
    edits: [
      {
        file: '../src/path.ts',
        find: '      ExprTypeId in that &&\n      Node.key(this.node) === Node.key((that as Expr<never, unknown>).node)',
        replace: '      ExprTypeId in that',
      },
    ],
    tests,
  },
  {
    name: 'pathProto Equal drops ExprTypeId guard',
    edits: [
      {
        file: '../src/path.ts',
        find: "    return (\n      typeof that === 'object' &&\n      that !== null &&\n      ExprTypeId in that &&\n      Node.key(this.node) === Node.key((that as Expr<never, unknown>).node)\n    )",
        replace: '    return true',
      },
    ],
    tests,
  },
  {
    name: 'pathProto Hash ignores Node.key',
    edits: [
      {
        file: '../src/path.ts',
        find: '  [Hash.symbol](this: { readonly node: Node.Node }): number {\n    return Hash.string(Node.key(this.node))\n  },',
        replace:
          '  [Hash.symbol](this: { readonly node: Node.Node }): number {\n    return Hash.random(this)\n  },',
      },
    ],
    tests,
  },
  {
    name: 'pathProto Inspectable NodeInspectSymbol returns wrong string',
    edits: [
      {
        file: '../src/path.ts',
        find: '  [Inspectable.NodeInspectSymbol](this: { readonly segments: ReadonlyArray<string> }) {\n    return `Path(${format(this.segments)})`\n  },',
        replace:
          "  [Inspectable.NodeInspectSymbol](this: { readonly segments: ReadonlyArray<string> }) {\n    return 'Path()'\n  },",
      },
    ],
    tests,
  },
  {
    name: 'PathAccessor Proxy drops Equal.symbol pass-through',
    edits: [
      {
        file: '../src/path.ts',
        find: '        prop === Equal.symbol ||\n        prop === Hash.symbol ||',
        replace: '        prop === Hash.symbol ||',
      },
    ],
    tests,
  },
  {
    name: 'PathAccessor Proxy drops Hash.symbol pass-through',
    edits: [
      {
        file: '../src/path.ts',
        find: '        prop === Equal.symbol ||\n        prop === Hash.symbol ||',
        replace: '        prop === Equal.symbol ||',
      },
    ],
    tests,
  },
]
