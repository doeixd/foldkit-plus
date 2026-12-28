const tests = ['packages/metakit/test/option-tag.test.ts']
export default [
  {
    name: 'a path rereads the tag after opening a place',
    edits: [
      {
        file: '../src/loweredOption.ts',
        find: 'effectOptionTag(owner, shape.descriptor)',
        replace: 'effectOptionTag(owner)',
      },
    ],
    tests,
  },
  {
    name: 'a held Option needs only the prototype',
    edits: [
      {
        file: '../src/effectValue.ts',
        find: "return tag === 'some' || tag === 'none'",
        replace: 'return underOption(value)',
      },
    ],
    tests,
  },
  {
    name: 'a path overlooks an accessor tag',
    edits: [
      {
        file: '../src/loweredOption.ts',
        find: 'effectOptionTag(owner, shape.descriptor) !== undefined',
        replace:
          "effectOptionTag(owner, shape.descriptor) !== undefined && effectOptionTag(owner, shape.descriptor) !== 'accessor'",
      },
    ],
    tests,
  },
]
