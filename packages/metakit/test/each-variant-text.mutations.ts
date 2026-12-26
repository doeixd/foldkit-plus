const tests = ['packages/metakit/test/each-variant-text.test.ts']
export default [
  {
    name: 'choose a row reconstruction after its discriminants have collapsed',
    edits: [
      {
        file: '../src/machineEachSubstitute.ts',
        find: 'if (Option.isSome(collapsed)) {',
        replace: 'if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'reject a distinguishable row discriminant containing one unpaired surrogate',
    edits: [
      {
        file: '../src/variantWrite.ts',
        find: 'const other = stored.get(text)',
        replace: 'const other = text !== tag ? tag : stored.get(text)',
      },
    ],
    tests,
  },
]
