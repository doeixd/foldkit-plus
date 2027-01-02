const tests = ['packages/metakit/test/fn-strict-composition.test.ts']

export default [
  {
    name: 'a guarded call leaves an obligation no condition reads unevaluated (#702)',
    edits: [
      {
        file: '../src/fnGuardedCall.ts',
        find: "    if (conditions.length === before && !Node.$is('Path')(obExpr) && !cannotRefuse(obExpr)) {",
        replace: '    if (false) {',
      },
    ],
    tests,
  },
]
