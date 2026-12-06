export default [
  {
    name: 'a table lookup compares only the first part of a colliding key',
    edits: [
      {
        file: '../src/keyedTable.ts',
        find: 'const at = slot.keys.indexOf(key)\n      return at === -1 ? undefined : slot.ords[at]',
        replace:
          "const at = slot.keys.findIndex(held => String(held).split(',')[0] === String(key).split(',')[0])\n      return at === -1 ? undefined : slot.ords[at]",
      },
    ],
    tests: ['packages/metakit/test/keyed-collision.test.ts'],
  },
]
