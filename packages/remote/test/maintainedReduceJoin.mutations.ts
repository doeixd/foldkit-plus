export default [
  {
    name: 'reduceKeeper folds changes in where they arrive with no policy (K29)',
    edits: [
      {
        file: '../src/maintained/reduce.ts',
        find: '      if (!reorders) {\n        dirty = true\n        return\n      }\n',
        replace: '',
      },
      {
        file: '../src/maintained/reduce.ts',
        find: '    properties.invertible === undefined ? undefined : forwardOp.claims.invertible?.inverse',
        replace: '    forwardOp.claims.invertible?.inverse',
      },
    ],
    tests: ['packages/remote/test/maintainedReduceJoin.test.ts'],
  },
  {
    name: 'classifyOperation reads the claims with no policy (K29)',
    edits: [
      {
        file: '../src/maintained/classify.ts',
        find: 'if (properties.commutative === undefined || properties.associative === undefined) {',
        replace: 'if (op.descriptor.claims.commutative !== true) {',
      },
    ],
    tests: ['packages/remote/test/maintainedReduceJoin.test.ts'],
  },
  {
    name: 'reduceKeeper skips inverse on replace',
    edits: [
      {
        file: '../src/maintained/reduce.ts',
        find: '    if (inverse !== undefined) {\n      change(() => {\n        const without = inverse(current, bv)',
        replace:
          '    if (false && inverse !== undefined) {\n      change(() => {\n        const without = inverse(current, bv)',
      },
    ],
    tests: ['packages/remote/test/maintainedReduceJoin.test.ts'],
  },
  {
    name: 'joinKeeper forgets to remove old target on reparent',
    edits: [
      {
        file: '../src/maintained/join.ts',
        find: '      if (prevTarget !== undefined) {\n        reverse.remove(prevTarget, key)',
        replace:
          '      if (false && prevTarget !== undefined) {\n        reverse.remove(prevTarget, key)',
      },
    ],
    tests: ['packages/remote/test/maintainedReduceJoin.test.ts'],
  },
  {
    name: 'joinKeeper keeps a bucket in arrival order (#707)',
    edits: [
      {
        file: '../src/maintained/join.ts',
        find: '      .sort((a, b) => (order.get(a) ?? Infinity) - (order.get(b) ?? Infinity))\n',
        replace: '',
      },
    ],
    tests: ['packages/remote/test/maintainedReduceJoin.test.ts'],
  },
]
