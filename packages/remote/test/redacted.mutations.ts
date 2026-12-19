/** `pnpm mutate packages/remote/test/redacted.mutations.ts` */
const tests = ['packages/remote/test/redacted.test.ts']
const walker = '../src/redacted.ts'

export default [
  {
    name: 'a durable write is not checked',
    edits: [
      {
        file: '../src/writes.ts',
        find: 'if (durable)\n        assertStorable(',
        replace: 'if (false)\n        assertStorable(',
      },
    ],
    tests,
  },
  {
    name: 'a cache snapshot is not checked',
    edits: [
      {
        file: '../src/persistenceCore.ts',
        find: 'if (secrets.length > 0) throw',
        replace: 'if (false) throw',
      },
    ],
    tests,
  },
  {
    name: 'the encoded side of a codec is not walked',
    edits: [
      {
        file: walker,
        find: 'for (const link of ast.encoding ?? []) walk(link.to, path)',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a type parameter (an Option) is not walked',
    edits: [
      {
        file: walker,
        find: 'for (const parameter of ast.typeParameters) walk(parameter, path)',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a suspended Schema is not walked',
    edits: [{ file: walker, find: 'walk(ast.thunk(), path)', replace: '' }],
    tests,
  },
  {
    name: 'an array element is not walked',
    edits: [
      {
        file: walker,
        find: 'for (const element of ast.elements) walk(element, `${path}[]`)',
        replace: '',
      },
      {
        file: walker,
        find: 'for (const rest of ast.rest) walk(rest, `${path}[]`)',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a record value is not walked',
    edits: [
      {
        file: walker,
        find: 'for (const index of ast.indexSignatures) walk(index.type, `${path}[]`)',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'a Redacted nested in a plain value is not found',
    edits: [
      {
        file: walker,
        find: 'current.forEach(item => walk(item, `${path}[]`))',
        replace: '',
      },
      {
        file: walker,
        find: "for (const [key, item] of Object.entries(current))\n      walk(item, path === '' ? key : `${path}.${key}`)",
        replace: '',
      },
    ],
    tests,
  },
] as const
