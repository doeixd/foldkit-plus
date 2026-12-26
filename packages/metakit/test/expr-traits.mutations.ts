/**
 * Mutations for `Equal`, `Hash`, and `Inspectable` on `Expr` and `Path`:
 * `pnpm mutate packages/metakit/test/expr-traits.mutations.ts`
 */
const tests = ['packages/metakit/test/expr-traits.test.ts']

export default [
  {
    name: 'explicit storage throughout is treated as a Schema-free read',
    edits: [
      {
        file: '../src/nodeKey.ts',
        find: 'JSON.stringify(node.forms)',
        replace:
          "JSON.stringify(node.forms.positions.every(form => form === 'storage') ? node.forms.positions : node.forms)",
      },
    ],
    tests,
  },
  {
    name: 'fold bodies lose their read forms under a binder',
    edits: [
      {
        file: '../src/nodeKey.ts',
        find: 'within(part, inner, read)',
        replace: 'keyWithin(part, inner)',
      },
    ],
    tests,
  },
  {
    name: 'sameTerm identifies every read of a place',
    edits: [
      {
        file: '../src/nodeKey.ts',
        find: 'termKey(left) === termKey(right)',
        replace: 'key(left) === key(right)',
      },
    ],
    tests,
  },
  {
    name: 'expression wrappers compare only the structural key',
    edits: [
      {
        file: '../src/ops/core.ts',
        find: 'prototypeFor(Node.key, termKey)',
        replace: 'prototypeFor(Node.key, Node.key)',
      },
    ],
    tests,
  },
  {
    name: 'a path ignores the forms of a wrapped path',
    edits: [
      {
        file: '../src/path.ts',
        find: 'pathTermKey(left) === pathTermKey(right)',
        replace: 'pathKey(left) === pathKey(right)',
      },
    ],
    tests,
  },
  {
    name: 'a borrowed expression method reads the receiver',
    edits: [
      {
        file: '../src/ops/core.ts',
        find: 'const left = nodeOf(this)',
        replace: 'const left = this.node',
      },
    ],
    tests,
  },
  {
    name: 'literal keys use a different spelling from wrapped literals',
    edits: [
      {
        file: '../src/nodeKey.ts',
        find: 'return rootKey(node, literalWithin)',
        replace: "return 'literal:' + rootKey(node, literalWithin)",
      },
    ],
    tests,
  },
  {
    name: 'a borrowed literal hash seeds the cache for a call',
    edits: [{ file: '../src/nodeKey.ts', find: " || node._tag !== 'Lit'", replace: '' }],
    tests,
  },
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
    name: 'exprProto Equal drops term comparison',
    edits: [
      {
        file: '../src/ops/core.ts',
        find: 'return left._tag === right._tag && id === identity(right)',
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
        find: 'if (!isExpr(that)) return false',
        replace: 'if (!isExpr(that)) return true',
      },
    ],
    tests,
  },
  {
    name: 'exprProto Hash ignores Node.key',
    edits: [
      {
        file: '../src/ops/core.ts',
        find: 'return Hash.string(key(nodeOf(this)))',
        replace: 'return Hash.random(this)',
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
    name: 'pathProto Equal drops term comparison',
    edits: [
      {
        file: '../src/path.ts',
        find: 'pathTermKey(left) === pathTermKey(right)',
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
