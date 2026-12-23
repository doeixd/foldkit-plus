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
        file: '../src/absenceShape.ts',
        find: '      omitted: SchemaAST.isOptional(ast),',
        replace: '      omitted: false,',
      },
    ],
    tests,
  },
  {
    name: 'a null written onto an optional key is read as refused',
    edits: [
      {
        file: '../src/mayHold.ts',
        find: '    noValue: heldForms.null || heldForms.undefined || heldForms.omitted || heldForms.none,',
        replace: '    noValue: heldForms.null || heldForms.undefined || heldForms.none,',
      },
    ],
    tests,
  },
  {
    name: 'absenceOf reads an Option as no none',
    edits: [
      {
        file: '../src/absenceShape.ts',
        find: '      none: shape.isOption || containsOption(shape.inner),',
        replace: '      none: false,',
      },
    ],
    tests,
  },
  {
    name: 'Opt.isSome is true of a value that is absent',
    edits: [
      {
        file: '../src/ops/opt.ts',
        find: '): Expr<E, boolean> => Bool.not(isNone(value))',
        replace: '): Expr<E, boolean> => isNone(value)',
      },
    ],
    tests,
  },
  {
    name: 'a null written onto an Option is read as refused',
    edits: [
      {
        file: '../src/mayHold.ts',
        find: '    noValue: heldForms.null || heldForms.undefined || heldForms.omitted || heldForms.none,',
        replace: '    noValue: heldForms.null || heldForms.undefined || heldForms.omitted,',
      },
    ],
    tests,
  },
]
