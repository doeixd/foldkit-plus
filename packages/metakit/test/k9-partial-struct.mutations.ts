export default [
  {
    name: 'an omitted optional struct key counts as known',
    edits: [
      {
        file: '../src/ops/heldWhole.ts',
        find: `    return (
      read !== 'bad' &&
      read.present &&
      read.value !== undefined &&
      isWhole(read.value, Option.some(property.type), open, reads)
    )`,
        replace: `    return (
      read !== 'bad' &&
      (!read.present || read.value === undefined
        ? SchemaAST.isOptional(property.type)
        : isWhole(read.value, Option.some(property.type), open, reads))
    )`,
      },
    ],
    tests: ['packages/metakit/test/k9-partial-struct.test.ts'],
  },
]
