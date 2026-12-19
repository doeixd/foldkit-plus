export default [
  {
    name: 'facts: walk each operand again for the bounded-call test',
    edits: [
      {
        file: '../src/ops/kind.ts',
        find: 'operands.every(([safe]) => safe)',
        replace: 'args.every(cannotRefuse)',
      },
    ],
    tests: ['packages/metakit/test/facts-timing.test.ts'],
  },
]
