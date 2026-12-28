const tests = ['packages/metakit/test/compiled-step-option-field.test.ts']

export default [
  {
    name: 'a compiled path leaves the Option wrapper on a read',
    edits: [
      {
        file: '../src/loweredOption.ts',
        find: 'return option === undefined ? value : heldIn(option)',
        replace: 'return value',
      },
    ],
    tests,
  },
  {
    name: 'a compiled write stores a present zero as None',
    edits: [
      {
        file: '../src/loweredHold.ts',
        find: 'if (value === null) return none()',
        replace: 'if (value === null || value === 0) return none()',
      },
    ],
    tests,
  },
  {
    name: 'the bundle treats Options as nullable integer slots',
    edits: [
      {
        file: '../src/bundleSlots.ts',
        find: 'if (forms.none) return refuse(describeAst(ast))',
        replace:
          "if (forms.none) return Result.succeed({ path: segments, kind: 'int', nullable: true })",
      },
    ],
    tests,
  },
]
