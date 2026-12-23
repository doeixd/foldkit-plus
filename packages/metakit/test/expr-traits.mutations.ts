/**
 * Mutations for `Equal`, `Hash`, and `Inspectable` on `Expr` and `Path`:
 * `pnpm mutate packages/metakit/test/expr-traits.mutations.ts`
 */
const tests = ['packages/metakit/test/expr-traits.test.ts']

export default [
  {
    name: 'hashing a borrowed path method reads an unverified receiver',
    edits: [
      { file: '../src/path.ts', find: 'pathKey(pathNode(this))', replace: 'pathKey(this.node)' },
    ],
    tests,
  },
  {
    name: 'path equality reads an unverified receiver',
    edits: [
      {
        file: '../src/path.ts',
        find: 'const left = pathNode(this)',
        replace: 'const left = this.node',
      },
    ],
    tests,
  },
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
        find: '  [Inspectable.NodeInspectSymbol]: shown,',
        replace: "  [Inspectable.NodeInspectSymbol]: () => 'Expr()',",
      },
    ],
    tests,
  },
  {
    name: 'pathProto Equal drops Node.key comparison',
    edits: [
      {
        file: '../src/path.ts',
        find: 'pathKey(left) === pathKey(right)',
        replace: 'true',
      },
    ],
    tests,
  },
  {
    name: 'pathProto Equal takes any value for an equal path',
    edits: [
      {
        file: '../src/path.ts',
        find: '    if (!isExpr(that)) return false',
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
        find: '  [Hash.symbol](this: AnyPath): number {\n    return Hash.string(pathKey(pathNode(this)))\n  },',
        replace: '  [Hash.symbol](this: AnyPath): number {\n    return Hash.random(this)\n  },',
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
