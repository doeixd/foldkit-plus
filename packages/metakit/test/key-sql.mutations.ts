/** Mutations for a structured key in SQL (`sqlKeyed.ts`), killed by `key-sql.test.ts`. */
export default [
  {
    name: 'toKeyWhere: bind the caller’s key, read again, in place of the one admitted',
    edits: [
      {
        file: '../src/sqlKeyed.ts',
        find: '  const key = declared.key.decode(declared.key.encode(given))\n',
        replace: '  const key = declared.key.encode(given) === undefined ? undefined : given\n',
      },
    ],
    tests: ['packages/metakit/test/key-sql.test.ts'],
  },
]
