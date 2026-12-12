/**
 * Mutations for the table of `docs/semantics.md` ("No value"), held by
 * `test/absence-table.test.ts`: `pnpm mutate packages/metakit/test/absence-table.mutations.ts`
 */
const tests = ['packages/metakit/test/absence-table.test.ts']

export default [
  {
    name: 'absenceOf reads no key as left out',
    edits: [
      {
        file: '../src/absence.ts',
        find: '  const omitted = SchemaAST.isOptional(ast)',
        replace: '  const omitted = false',
      },
    ],
    tests,
  },
  {
    name: 'absenceOf stores a null written onto an optional key where the key is held',
    edits: [
      {
        file: '../src/absence.ts',
        find: "? 'whereAbsent'",
        replace: "? 'fits'",
      },
    ],
    tests,
  },
  {
    name: 'absenceOf reads an Option as no none',
    edits: [
      {
        file: '../src/absence.ts',
        find: '    none: isOption || containsOption(current),',
        replace: '    none: false,',
      },
    ],
    tests,
  },
  {
    name: 'Opt.isSome is true of a value that is absent',
    edits: [
      {
        file: '../src/ops/opt.ts',
        find: '): Expr<EnvOfInput<I>, boolean> => Bool.not(isNone(value))',
        replace: '): Expr<EnvOfInput<I>, boolean> => isNone(value)',
      },
    ],
    tests,
  },
  {
    name: 'a step that writes null onto an Option stores a none no more',
    edits: [
      {
        file: '../src/absence.ts',
        find: '    forms.null || (isOption && !forms.undefined && !isNestedOption)',
        replace: '    forms.null',
      },
    ],
    tests,
  },
]
