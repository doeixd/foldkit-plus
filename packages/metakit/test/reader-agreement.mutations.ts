const tests = ['packages/metakit/test/reader-agreement.test.ts']

export default [
  {
    name: 'residual multiplication treats zero as the identity',
    edits: [
      {
        file: '../src/ops/arith.ts',
        find: "properties: { identity: { value: 1, side: 'both' } },",
        replace: "properties: { identity: { value: 0, side: 'both' } },",
      },
    ],
    // No agreement case multiplies; the property check holds every declared identity to the evaluator.
    tests: [...tests, 'packages/metakit/test/properties.test.ts'],
  },
  {
    name: 'reference ord.lt compares its arguments in reverse',
    edits: [
      {
        file: '../src/ops/eval.ts',
        find: '      return Node.isForeign(op)\n        ? applyForeign(op, values, foreign, frameOf(foreign, reads))\n        : applyCallOp(op, values, args, reads)',
        // The operator is shared. Reverse the comparison only at the reference call site.
        replace: `      if (Node.isForeign(op)) return applyForeign(op, values, foreign, frameOf(foreign, reads))
      const answer = applyCallOp(op, values, args, reads)
      return op.id === 'ord.lt' && typeof answer === 'boolean'
        ? Node.apply(op, [values[1], values[0]])
        : answer`,
      },
    ],
    tests,
  },
  {
    name: 'prepared If drops a refusal from its condition',
    edits: [
      {
        file: '../src/interpreterPrepare.ts',
        find: '          if (c === null || Node.isRefusal(c)) return c',
        replace: '          if (c === null) return c',
      },
    ],
    tests,
  },
  {
    name: 'prepared Match skips the NUL screen for strings',
    edits: [
      {
        file: '../src/interpreterPrepare.ts',
        find: "          if (typeof target === 'string' && !hasNul(target)) {",
        replace: "          if (typeof target === 'string') {",
      },
    ],
    tests,
  },
  {
    name: 'prepared Match skips the NUL screen for records',
    edits: [
      {
        file: '../src/interpreterPrepare.ts',
        find: '          } else {\n            const taken = matchArm(match, target)',
        replace:
          "          } else if (target === null || Array.isArray(target) || typeof target === 'string') {\n            const taken = matchArm(match, target)",
      },
    ],
    tests,
  },
]
